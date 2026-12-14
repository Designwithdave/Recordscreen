(async () => {
  const targets = await fetch('http://127.0.0.1:9223/json/list').then((response) => response.json());
  const target = targets.find((entry) => entry.type === 'page' && entry.url.includes(':5173'));
  if (!target) throw new Error('Electron renderer page not found');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data.toString());
    if (!message.id || !pending.has(message.id)) return;
    const entry = pending.get(message.id);
    pending.delete(message.id);
    message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const commandId = ++id;
    pending.set(commandId, { resolve, reject });
    socket.send(JSON.stringify({ id: commandId, method, params }));
  });
  const result = await send('Runtime.evaluate', {
    expression: `(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.toLowerCase().includes('cancel export')); if (!button) return false; button.click(); return true; })()`,
    returnByValue: true,
    userGesture: true,
  });
  console.log('cancel clicked:', result.result?.value);
  socket.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });