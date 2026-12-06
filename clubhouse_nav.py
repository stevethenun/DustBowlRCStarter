"""Shared signed-in header: the same tools in the same order on every club page."""

PAGES = frozenset({
    "/index.html", "/raceday.html", "/calendar.html", "/pit-board.html",
    "/race-control.html", "/upload.html", "/lapmonitor-check.html", "/live.html",
})

GROUPS = (
    ("01", "Clubhouse", (
        ("/", "Race days", "Results & lap times"),
        ("/calendar.html", "Calendar", "Upcoming race days"),
        ("/pit-board.html", "Pit board", "Now racing & up next"),
    )),
    ("02", "Race crew", (
        ("/race-control.html", "Race console", "Run the clock"),
        ("/upload.html", "Upload results", "Import LapMonitor JSON"),
        ("/lapmonitor-check.html", "Bluetooth check", "Test on Android"),
    )),
)

FLAG = """<svg class="track-flag" width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
<path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M5 22V4h15v12H5"/>
<path fill="currentColor" d="M5 4h5v4H5zm10 0h5v4h-5zm-5 4h5v4h-5zm-5 4h5v4H5zm10 0h5v4h-5z"/>
</svg>"""


def header(page):
    active = "/" if page in {"/index.html", "/raceday.html"} else page

    def current(path):
        if path != active:
            return ""
        return ' aria-current="location"' if page == "/raceday.html" else ' aria-current="page"'

    groups = []
    for number, title, entries in GROUPS:
        links = "".join(f'<li><a href="{path}"{current(path)}><strong>{label}</strong>'
                        f'<small>{hint}</small></a></li>' for path, label, hint in entries)
        groups.append(f'<div class="track-menu-group"><p><span aria-hidden="true">{number} / </span>{title}</p>'
                      f'<ul>{links}</ul></div>')

    return f"""<header class="mast">
  <div class="site-width mast-inner">
    <a href="/" class="brand" aria-label="Dust Bowl RC home">
      <img class="club-brand-mark" src="/images/dust-bowl-club-mark.webp" width="180" height="153" alt="">
      <span><strong>DUST BOWL <em>RC</em></strong><small>THE CLUBHOUSE</small></span>
    </a>
    <nav class="track-nav" aria-label="Clubhouse">
      <a class="track-live" href="/live.html" aria-label="Live standings"{current("/live.html")}>Live</a>
      <details class="track-menu" id="track-menu">
        <summary>{FLAG}<span>Menu</span></summary>
        <div class="track-menu-panel">
          <div class="track-menu-title">Track directory</div>
          <div class="track-menu-groups">{"".join(groups)}</div>
          <form method="post" action="/logout"><button type="submit">Sign out</button></form>
        </div>
      </details>
    </nav>
  </div>
</header>"""
