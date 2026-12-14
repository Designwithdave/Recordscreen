(async () => {
  const targets = await fetch('http://127.0.0.1:9223/json/list').then((response) => response.json());
  const target = targets.find((entry) => entry.type === 'page' && entry.url.includes(':5173'));
  console.log('CDP page URL:', target?.url);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('evaluate timeout')), 10000);
    socket.addEventListener('message', (event) => { const message = JSON.parse(event.data.toString()); if (message.id === 1) { clearTimeout(timer); resolve(message); } });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `JSON.stringify({href:location.href,ready:document.readyState,text:document.body.innerText.slice(0,500),media:!!document.querySelector('.editor-media-card'),video:!!document.querySelector('video'),theme:!!document.querySelector('.sr-theme')})`, returnByValue: true } }));
  });
  console.log('Renderer:', result.result?.result?.value);
  socket.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });