"""Скачивает выбранные фото автосервиса с Wikimedia Commons в assets/photos/.
Выводит авторов и лицензии для строки кредитов в подвале.
Запуск: python tools/fetch_photos.py
"""
import json
import os
import re
import time
import urllib.request
import urllib.parse
import urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "photos")
os.makedirs(OUT, exist_ok=True)

UA = {"User-Agent": "zcode-design/1.0 (local build; contact: none)"}

# slug -> (точное имя файла на Commons, ширина миниатюры)
PHOTOS = [
    ("hero-workshop", "File:Car repair in an auto shop with tools and equipment present on the floor and a partially disassembled vehicle on a lift.jpg", 1920),
    ("srv-diagnostic", "File:Close up of a car mechanic pulling the oil stick from the car and checking oil levels.jpg", 960),
    ("srv-oil", "File:Car mechanic checking oil levels.jpg", 960),
    ("srv-suspension", "File:Car mechanic worker repairing suspension of lifted automobile at auto repair garage shop.jpg", 960),
    ("srv-alignment", "File:Wheel alignment on a Ford Focus 3.jpg", 960),
    ("srv-gearbox", "File:Mechanic works in garage with car on lift.jpg", 960),
    ("srv-body", "File:Classic car restoration project taking place in a garage with focus on an orange Beetle car.jpg", 960),
]


def api(params):
    q = urllib.parse.urlencode(params)
    req = urllib.request.Request("https://commons.wikimedia.org/w/api.php?" + q, headers=UA)
    for attempt in range(4):
        try:
            return json.load(urllib.request.urlopen(req, timeout=30))
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 3:
                time.sleep(3 * (attempt + 1))
                continue
            raise
    raise RuntimeError("api failed")


def strip_html(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    return re.sub(r"\s+", " ", s).strip()


credits = []
for slug, title, width in PHOTOS:
    d = api({
        "action": "query", "titles": title, "prop": "imageinfo",
        "iiprop": "url|size|extmetadata", "iiurlwidth": str(width), "format": "json",
    })
    page = next(iter((d.get("query") or {}).get("pages", {}).values()))
    ii = (page.get("imageinfo") or [{}])[0]
    thumb = ii.get("thumburl") or ii.get("url")
    md = ii.get("extmetadata") or {}
    lic = strip_html((md.get("LicenseShortName") or {}).get("value", "?"))
    artist = strip_html((md.get("Artist") or {}).get("value", ""))
    artist = re.sub(r"^FOTO:\s*", "", artist)

    req = urllib.request.Request(thumb, headers=UA)
    data = urllib.request.urlopen(req, timeout=60).read()
    path = os.path.join(OUT, slug + ".jpg")
    with open(path, "wb") as f:
        f.write(data)
    credits.append((slug, lic, artist))
    print(f"{slug}.jpg  {len(data)//1024} KB  {lic}  {artist}")
    time.sleep(1.5)

print("\nCREDITS:")
print(" | ".join(f"{c[1]} {c[2]}" for c in credits))
