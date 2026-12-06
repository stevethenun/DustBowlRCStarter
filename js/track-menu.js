(() => {
  const menu = document.getElementById("track-menu");
  if (!menu) return;
  const toggle = menu.querySelector("summary");

  document.addEventListener("click", event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener("focusin", event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented || !menu.open) return;
    menu.open = false;
    toggle.focus();
  });
  window.addEventListener("pagehide", () => { menu.open = false; });
})();
