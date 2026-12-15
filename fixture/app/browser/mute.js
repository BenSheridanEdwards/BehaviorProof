// The live page's mute control. No accepted behaviour proves it, so the
// dogfood reach map leaves this file unmapped on purpose.
document.getElementById("mute").addEventListener("click", (event) => {
  const pressed = event.currentTarget.getAttribute("aria-pressed") === "true";
  event.currentTarget.setAttribute("aria-pressed", String(!pressed));
  event.currentTarget.textContent = pressed ? "Mute" : "Unmute";
});
