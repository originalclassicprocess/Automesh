// Readiness is an HTTP response, not the first Vite progress/warning on stdout.
export async function waitForBrowserTestServer(child, origin, timeoutMs = 45_000) {
  const url = new URL(origin);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.protocol !== 'http:') throw Error('Browser tests require loopback HTTP');
  let exited = child.exitCode !== null, failure;
  const onExit = () => { exited = true; }, onError = error => { failure = error; };
  child.once('exit', onExit); child.once('error', onError); child.stdout?.resume();
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (failure) throw failure;
      if (exited) throw Error('Browser test server exited before readiness');
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' });
        await response.body?.cancel();
        if (response.ok) return;
      } catch { /* Compilation/listener startup can take several seconds. */ }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Browser test server readiness timeout');
  } finally { child.off('exit', onExit); child.off('error', onError); }
}
