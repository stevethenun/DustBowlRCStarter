import unittest
from html.parser import HTMLParser
from collections import Counter

import clubhouse_nav
from hosted import ROOT


class Links(HTMLParser):
    def __init__(self, markup):
        super().__init__()
        self.links = Counter()
        self.current = []
        self.forms = []
        self.feed(markup)

    def handle_starttag(self, tag, attrs):
        attr = dict(attrs)
        if tag == "a":
            self.links[attr["href"]] += 1
            if "aria-current" in attr:
                self.current.append((attr["href"], attr["aria-current"]))
        if tag == "form":
            self.forms.append((attr["method"], attr["action"]))


class ClubhouseNavTest(unittest.TestCase):
    def test_all_templates_share_the_same_routes_and_mark_where_you_are(self):
        expected = Counter({"/" if page == "/index.html" else page: 1
                            for page in clubhouse_nav.PAGES if page != "/raceday.html"})
        expected["/"] += 1  # Club logo and Race days both go home.
        for page in clubhouse_nav.PAGES:
            with self.subTest(page=page):
                self.assertEqual((ROOT / page[1:]).read_text().count("<!-- CLUBHOUSE_HEADER -->"), 1)
                nav = Links(clubhouse_nav.header(page))
                self.assertEqual(nav.links, expected)
                self.assertEqual(nav.forms, [("post", "/logout")])
                path = "/" if page in ("/index.html", "/raceday.html") else page
                self.assertEqual(nav.current, [(path, "location" if page == "/raceday.html" else "page")])
