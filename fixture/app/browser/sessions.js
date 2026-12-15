// Joining a session from the list, or being refused.
document.querySelectorAll("[data-join]").forEach((button) =>
  button.addEventListener("click", () => {
    const result = document.getElementById("result");
    if (button.dataset.join === "expired") {
      result.hidden = false;
      result.className = "banner";
      result.innerHTML =
        "<strong>Refused</strong><div>This session has expired</div>";
    } else {
      location.href = "/sessions/live";
    }
  }),
);
