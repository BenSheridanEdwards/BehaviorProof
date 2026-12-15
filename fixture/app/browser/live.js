// The live session view: reconnecting brings the transcript back.
document.getElementById("reconnect").addEventListener("click", () => {
  document.getElementById("state").textContent = "Connected";
  document.getElementById("transcript").hidden = false;
});
