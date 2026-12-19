"""Static catalogue of Telegram gift artwork for the in-app cosmetic shop.

Names are sourced from the public Nxrix Telegram-Gifts reference list. The
corresponding WebP previews are served by the ssamy2/TG_Photos CDN. These are
visual gift types, not individually owned or transferable Telegram NFTs.
"""
from __future__ import annotations

import hashlib
import re

from urllib.parse import quote

GIFT_NAMES = [
    "Santa Hat", "Signet Ring", "Precious Peach", "Plush Pepe", "Spiced Wine",
    "Jelly Bunny", "Durov's Cap", "Perfume Bottle", "Eternal Rose", "Berry Box",
    "Vintage Cigar", "Magic Potion", "Kissed Frog", "Hex Pot", "Evil Eye",
    "Sharp Tongue", "Trapped Heart", "Skull Flower", "Scared Cat", "Spy Agaric",
    "Homemade Cake", "Genie Lamp", "Lunar Snake", "Party Sparkler", "Jester Hat",
    "Witch Hat", "Hanging Star", "Love Candle", "Cookie Heart", "Desk Calendar",
    "Jingle Bells", "Snow Mittens", "Voodoo Doll", "Mad Pumpkin", "Hypno Lollipop",
    "B-Day Candle", "Bunny Muffin", "Astral Shard", "Flying Broom", "Crystal Ball",
    "Eternal Candle", "Swiss Watch", "Ginger Cookie", "Mini Oscar", "Lol Pop",
    "Ion Gem", "Star Notepad", "Loot Bag", "Love Potion", "Toy Bear", "Diamond Ring",
    "Sakura Flower", "Sleigh Bell", "Top Hat", "Record Player", "Winter Wreath",
    "Snow Globe", "Electric Skull", "Tama Gadget", "Candy Cane", "Neko Helmet",
    "Jack-in-the-Box", "Easter Egg", "Bonded Ring", "Pet Snake", "Snake Box",
    "Xmas Stocking", "Big Year", "Holiday Drink", "Gem Signet", "Light Sword",
    "Restless Jar", "Nail Bracelet", "Heroic Helmet", "Bow Tie", "Heart Locket",
    "Lush Bouquet", "Whip Cupcake", "Joyful Bundle", "Cupid Charm", "Valentine Box",
    "Snoop Dogg", "Swag Bag", "Snoop Cigar", "Low Rider", "Westside Sign",
    "Stellar Rocket", "Jolly Chimp", "Moon Pendant", "Ionic Dryer", "Input Key",
    "Mighty Arm", "Artisan Brick", "Clover Pin", "Sky Stilettos", "Fresh Socks",
    "Happy Brownie", "Ice Cream", "Spring Basket", "Instant Ramen", "Faith Amulet",
    "Mousse Cake", "Bling Binky", "Money Pot", "Pretty Posy", "Khabib's Papakha",
    "UFC Strike",
    # Additional upgraded / collectible editions in the public artwork set.
    "Timeless Book", "Vice Cream", "Victory Medal", "Pool Float", "Surge Board",
    "Chill Flame", "Mood Pack", "Rare Bird", "Durov’s Glasses", "Liberty Figure",
    "Triple Meow", "Algorithm Cup", "Intelligence Cup", "White Gilded", "The Creation",
    "Digital Rain", "Ghostface",
    # Additional unupgraded editions.
    "1 May", "Telegram Pin", "Case", "Coconut Drink", "Coffin", "Durov's Figurine",
    "Easter Cake", "Eight Roses", "Gravestone", "Red Star", "Sand Castle",
    "Durov's Boots", "Durov's Coat", "Trojan Horse", "Gift 5897607679345427347",
    # Regular Telegram gifts published as individual artwork files.
    "Gift 5170145012310081615", "Gift 5170233102089322756",
    "Gift 5170250947678437525", "Gift 5168103777563050263",
    "Gift 5170144170496491616", "Gift 5170314324215857265",
    "Gift 5170564780938756245", "Gift 5168043875654172773",
    "Gift 5170690322832818290", "Gift 5170521118301225164",
    "Gift 6028601630662853006", "Gift 6046178578163303744",
    "Gift 5992502615223568003",
]

_SPECIAL_SLUGS = {
    "B-Day Candle": "bday_candle",
    "Durov's Cap": "durovs_cap",
    "Jack-in-the-Box": "jackinthebox",
    "Khabib's Papakha": "khabibs_papakha",
    "1 May": "may",
}
_ASSET_BASE = "https://cdn.jsdelivr.net/gh/ssamy2/TG_Photos@main/webp/by_name/"


def gift_slug(name: str) -> str:
    if name in _SPECIAL_SLUGS:
        return _SPECIAL_SLUGS[name]
    clean = name.lower().replace("'", "").replace("’", "")
    clean = re.sub(r"[^a-z0-9]+", "_", clean).strip("_")
    return clean


def get_gift_catalog() -> list[dict]:
    """Return deterministic cosmetic prices and art URLs for every listed gift."""
    items: list[dict] = []
    seen: set[str] = set()
    for name in GIFT_NAMES:
        slug = gift_slug(name)
        if slug in seen:
            continue
        seen.add(slug)
        score = int(hashlib.sha256(slug.encode()).hexdigest()[:2], 16) % 100
        if score < 55:
            rarity, price_cents = "common", 1_500
        elif score < 80:
            rarity, price_cents = "rare", 3_000
        elif score < 94:
            rarity, price_cents = "epic", 6_000
        else:
            rarity, price_cents = "legendary", 12_000
        items.append({
            "key": hashlib.sha256(f"owerpass-gift:{slug}".encode()).hexdigest()[:24],
            "name": name,
            "emoji": "🎁",
            "stars": 0,
            "price": price_cents / 100,
            "price_cents": price_cents,
            "rarity": rarity,
            "sticker_file_id": f"cdn:{slug}",
            "image_url": _ASSET_BASE + quote(slug, safe="_") + ".webp",
            "animated": False,
            "video": False,
            "is_premium": False,
            "total_count": None,
            "remaining_count": None,
            "personal_remaining_count": None,
            "background": {},
        })
    return items
