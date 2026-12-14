const targets = await fetch("http://127.0.0.1:9223/json/list").then((response) => response.json());
const target = targets.find((entry) => entry.type === "page" && entry.url.includes(":5173"));
if (!target) throw new Error("No app renderer target");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id !== 1) return;
  console.log(message.result?.result?.value ?? "cancel button missing");
  socket.close();
});
socket.send(JSON.stringify({
  id: 1,
  method: "Runtime.evaluate",
  params: {
    expression: "(()=>{const b=[...document.querySelectorAll('button')].find(x=>/Cancel export/i.test(x.textContent));if(b){b.click();return 'cancel clicked'}return 'cancel button missing'})()",
    returnByValue: true,
    userGesture: true,
  },
}));
