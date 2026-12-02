import { createHash } from 'node:crypto';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const account=v=>typeof v==='string'&&/^mesh1[a-z0-9]{30,64}$/.test(v);
const token=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{22,86}$/.test(v);
const hash=v=>createHash('sha256').update(v).digest('base64url');
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join()===keys.sort().join();
const DAY=86400000;
export function initializeGroupNotifications(db){
  db.exec(`CREATE TABLE IF NOT EXISTS group_notification_policies(account TEXT NOT NULL,device TEXT NOT NULL,room TEXT NOT NULL,members TEXT NOT NULL,muted INTEGER NOT NULL,mentions INTEGER NOT NULL,visible_until INTEGER NOT NULL,PRIMARY KEY(account,device,room));
    CREATE TABLE IF NOT EXISTS group_notification_jobs(id TEXT PRIMARY KEY,account TEXT NOT NULL,device TEXT NOT NULL,room TEXT NOT NULL,sender TEXT NOT NULL,mention INTEGER NOT NULL,kind TEXT NOT NULL,due INTEGER NOT NULL,expires INTEGER NOT NULL,attempts INTEGER NOT NULL,lease INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS group_notification_due ON group_notification_jobs(due,lease);`);
}
// Separate grants: joining a group never authorizes personal-chat notifications.
// Group IDs are opaque random IDs; names, text, file descriptors and keys are absent.
export function createGroupNotifications({database,now,budget,requireDevice,send,pushOptions,removeDevice}){
  const policy=(to,device,room)=>database().prepare('SELECT * FROM group_notification_policies WHERE account=? AND device=? AND room=?').get(to,device,room);
  const permitted=(p,sender,mention)=>p&&JSON.parse(p.members).includes(sender)&&p.muted!==-1&&p.muted<=now()&&p.visible_until<=now()&&(!p.mentions||mention);
  return {
    clean(){const db=database();db.prepare('DELETE FROM group_notification_jobs WHERE expires<=?').run(now());db.exec('DELETE FROM group_notification_policies WHERE NOT EXISTS(SELECT 1 FROM devices WHERE devices.account=group_notification_policies.account AND devices.device=group_notification_policies.device)');},
    async execute(action,input){
      const db=database(),b=input.body;
      if(action==='group-policy'){
        requireDevice(input);
        if(!exact(b,['groups'])||!Array.isArray(b.groups)||b.groups.length>12)throw Error('notifications_input');
        const ids=new Set();
        for(const g of b.groups){
          if(!exact(g,['id','members','muted','mentions','viewing'])||!uuid(g.id)||ids.has(g.id)||!Array.isArray(g.members)||g.members.length>9||new Set(g.members).size!==g.members.length||g.members.some(p=>!account(p)||p===input.account)||
            !Number.isSafeInteger(g.muted)||g.muted!==-1&&(g.muted<0||g.muted>now()+DAY+60000)||typeof g.mentions!=='boolean'||typeof g.viewing!=='boolean')throw Error('notifications_input');
          ids.add(g.id);
        }
        db.exec('BEGIN IMMEDIATE');
        try{
          db.prepare('DELETE FROM group_notification_policies WHERE account=? AND device=?').run(input.account,input.device);
          for(const g of b.groups)db.prepare('INSERT INTO group_notification_policies VALUES(?,?,?,?,?,?,?)').run(input.account,input.device,g.id,JSON.stringify(g.members),g.muted,Number(g.mentions),g.viewing?now()+25000:0);
          for(const job of db.prepare('SELECT * FROM group_notification_jobs WHERE account=? AND device=?').all(input.account,input.device))if(!permitted(policy(job.account,job.device,job.room),job.sender,job.mention))db.prepare('DELETE FROM group_notification_jobs WHERE id=?').run(job.id);
          db.exec('COMMIT');
        }catch(e){db.exec('ROLLBACK');throw e;}
        return {updated:true};
      }
      if(action!=='group-notify')return;
      if(!exact(b,['to','group','event','mention','kind'])||!account(b.to)||b.to===input.account||!uuid(b.group)||!token(b.event)||typeof b.mention!=='boolean'||!['message','attempt','cancel'].includes(b.kind))throw Error('notifications_input');
      budget(`send:${input.account}`,60);
      for(const d of db.prepare('SELECT * FROM devices WHERE account=? AND expires>? LIMIT 16').all(b.to,now())){
        const p=policy(b.to,d.device,b.group);
        if(!p||!JSON.parse(p.members).includes(input.account))continue;
        const id=hash(`group:${b.to}:${d.device}:${b.group}:${input.account}`),eventId=hash(`${id}:${b.event}:${b.kind}`);
        if(b.kind==='cancel'){
          // Cancel both phases, including requests from older clients.
          for(const key of [hash(`${id}:${b.event}`),hash(`${id}:${b.event}:attempt`),hash(`${id}:${b.event}:message`)])
            if(db.prepare('SELECT count(*) n FROM events').get().n<50000)db.prepare('INSERT OR IGNORE INTO events VALUES(?,?)').run(key,now()+DAY);
          if(db.prepare('SELECT event FROM job_events WHERE id=?').get(id)?.event===b.event)db.prepare('DELETE FROM group_notification_jobs WHERE id=?').run(id);
          continue;
        }
        if(db.prepare('SELECT id FROM events WHERE id=?').get(eventId))continue;
        if(db.prepare('SELECT count(*) n FROM events').get().n>=50000||db.prepare('SELECT count(*) n FROM group_notification_jobs').get().n>=10000)throw Error('notifications_capacity');
        db.prepare('INSERT INTO events VALUES(?,?)').run(eventId,now()+DAY);
        const previous=db.prepare('SELECT kind FROM group_notification_jobs WHERE id=? AND expires>?').get(id,now());
        if(!permitted(p,input.account,b.mention)||previous&&!(previous.kind==='attempt'&&b.kind==='message'))continue;
        db.prepare('INSERT OR REPLACE INTO group_notification_jobs VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,b.to,d.device,b.group,input.account,Number(b.mention),b.kind,now(),now()+3600000,0,0);
        db.prepare('INSERT OR REPLACE INTO job_events VALUES(?,?)').run(id,b.event);
      }
      return {accepted:true};
    },
    async drain(){
      const db=database();
      for(let n=0;n<8;n++){
        const job=db.prepare('SELECT * FROM group_notification_jobs WHERE due<=? AND lease<=? AND attempts<4 ORDER BY due LIMIT 1').get(now(),now());if(!job)break;
        const lease=now()+30000;
        if(!db.prepare('UPDATE group_notification_jobs SET lease=? WHERE id=? AND lease<=?').run(lease,job.id,now()).changes)continue;
        const d=db.prepare('SELECT * FROM devices WHERE account=? AND device=? AND expires>?').get(job.account,job.device,now());
        if(!d||!permitted(policy(job.account,job.device,job.room),job.sender,job.mention)){db.prepare('DELETE FROM group_notification_jobs WHERE id=? AND kind=? AND lease=?').run(job.id,job.kind,lease);continue;}
        try{
          await send(JSON.parse(d.subscription),JSON.stringify({protocol:'automesh-notifications-v1',kind:job.mention?'group-mention':job.kind==='attempt'?'group-attempt':'group-message',locale:d.locale}),pushOptions(job.id,Math.max(1,Math.floor((job.expires-now())/1000))));
          db.prepare('UPDATE group_notification_jobs SET attempts=4,expires=?,lease=0 WHERE id=? AND kind=? AND lease=?').run(now()+60000,job.id,job.kind,lease);
        }catch(e){if([404,410].includes(e.statusCode))removeDevice(job.account,job.device);else db.prepare('UPDATE group_notification_jobs SET attempts=attempts+1,due=?,lease=0 WHERE id=? AND kind=? AND lease=?').run(now()+Math.min(300000,15000*2**job.attempts),job.id,job.kind,lease);}
      }
    },
  };
}
