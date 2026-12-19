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


# Market-floor snapshot, not fabricated rarity scores. USD floors come from the
# Fawri Stars cross-market table (Portals, MRKT, GetGems, other TON markets and
# Telegram), refreshed 2026-12-19 03:23 UTC. Collection floors are indicative;
# a specific NFT's model/backdrop/serial can materially change its value.
MARKET_CHECKED_AT = "2026-12-19"
MARKET_SOURCE = "Fawri Stars · lowest cross-market collection floor"
MARKET_SOURCE_URL = "https://fawristars.com/en/telegram-gift-price/"
USD_UAH_RATE = 45.2542  # NBU rate published for 2026-12-20
PRICE_CAP_UAH = 100_000
UNLISTED_VISUAL_PRICE_UAH = 150

_MARKET_USD = {
    "Plush Pepe": 5330.00,
    "Heart Locket": 1164.00,
    "Algorithm Cup": 1138.00,
    "Intelligence Cup": 766.00,
    "Resistance Dog": 447.00,
    "Durov's Cap": 324.00,
    "Scared Cat": 218.00,
    "Precious Peach": 208.00,
    "Heroic Helmet": 142.00,
    "Hoarse Horse": 114.00,
    "Astral Shard": 108.00,
    "Loot Bag": 106.00,
    "Nail Bracelet": 103.00,
    "Durov's Glasses": 100.00,
    "Mighty Arm": 97.27,
    "Westside Sign": 97.23,
    "Perfume Bottle": 68.93,
    "Artisan Brick": 61.03,
    "Low Rider": 60.26,
    "Ion Gem": 59.73,
    "Mini Oscar": 56.59,
    "Gem Signet": 54.38,
    "Magic Potion": 49.92,
    "Swiss Watch": 49.51,
    "Kissed Frog": 43.19,
    "Sharp Tongue": 39.04,
    "Bonded Ring": 34.16,
    "Vintage Cigar": 33.61,
    "Neko Helmet": 32.96,
    "Voodoo Doll": 32.56,
    "Toy Bear": 30.03,
    "Diamond Ring": 29.28,
    "Signet Ring": 28.98,
    "Genie Lamp": 28.38,
    "Rare Bird": 23.58,
    "Electric Skull": 23.28,
    "Eternal Rose": 23.25,
    "Khabib's Papakha": 22.53,
    "Bling Binky": 21.78,
    "Cupid Charm": 19.44,
    "Sky Stilettos": 18.09,
    "Trapped Heart": 14.99,
    "UFC Strike": 14.26,
    "Lucky Locket": 14.18,
    "Ionic Dryer": 13.25,
    "Snoop Cigar": 13.07,
    "Love Potion": 12.76,
    "Crystal Ball": 10.99,
    "Record Player": 10.84,
    "Valentine Box": 10.71,
    "Myth Mask": 10.66,
    "Skull Flower": 10.39,
    "Flying Broom": 10.29,
    "Mad Pumpkin": 10.10,
    "Fine Pen": 10.01,
    "Love Candle": 9.43,
    "Sakura Flower": 9.00,
    "Jingle Bells": 8.20,
    "Top Hat": 8.11,
    "Hanging Star": 7.81,
    "Sleigh Bell": 7.71,
    "Jelly Bunny": 7.51,
    "Berry Box": 7.43,
    "Bunny Muffin": 7.28,
    "Evil Eye": 7.05,
    "Joyful Bundle": 7.00,
    "Snow Mittens": 6.98,
    "Jolly Chimp": 6.95,
    "Santa Hat": 6.34,
    "Snow Globe": 5.93,
    "Mirage Lamp": 5.72,
    "Surge Board": 5.63,
    "Spy Agaric": 5.57,
    "Input Key": 5.48,
    "Eternal Candle": 5.25,
    "Light Sword": 5.20,
    "Faith Amulet": 5.14,
    "Moon Pendant": 5.02,
    "Snoop Dogg": 4.99,
    "Swag Bag": 4.98,
    "Liberty Figure": 4.95,
    "Lush Bouquet": 4.92,
    "Witch Hat": 4.80,
    "Desk Calendar": 4.75,
    "Bow Tie": 4.73,
    "Restless Jar": 4.58,
    "Spring Basket": 4.58,
    "Cookie Heart": 4.51,
    "Winter Wreath": 4.51,
    "Hex Pot": 4.40,
    "Homemade Cake": 4.40,
    "Clover Pin": 4.36,
    "Party Sparkler": 4.28,
    "Pretty Posy": 4.28,
    "Ginger Cookie": 4.24,
    "Tama Gadget": 4.24,
    "B-Day Candle": 4.22,
    "Mousse Cake": 4.21,
    "Money Pot": 4.20,
    "Stellar Rocket": 4.20,
    "Spiced Wine": 4.17,
    "Star Notepad": 4.14,
    "Timeless Book": 4.07,
    "Jack-in-the-Box": 3.98,
    "Victory Medal": 3.97,
    "Holiday Drink": 3.97,
    "Mood Pack": 3.95,
    "Happy Brownie": 3.91,
    "Hypno Lollipop": 3.90,
    "Fresh Socks": 3.90,
    "Pet Snake": 3.75,
    "Jester Hat": 3.75,
    "Whip Cupcake": 3.68,
    "Candy Cane": 3.68,
    "Big Year": 3.68,
    "Easter Egg": 3.66,
    "Ice Cream": 3.65,
    "Pool Float": 3.62,
    "Xmas Stocking": 3.62,
    "Instant Ramen": 3.60,
    "Snake Box": 3.60,
    "Lunar Snake": 3.58,
    "Vice Cream": 3.57,
    "Lol Pop": 3.56,
    "Chill Flame": 2.91,
}


def _normal_name(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", value.lower().replace("’", "'")).strip("_")


MARKET_USD_BY_SLUG = {_normal_name(name): value for name, value in _MARKET_USD.items()}


def get_gift_catalog() -> list[dict]:
    """Return gift art with market-based UAH floors, capped at 100,000 UAH."""
    items: list[dict] = []
    seen: set[str] = set()
    for name in GIFT_NAMES:
        slug = gift_slug(name)
        if slug in seen:
            continue
        seen.add(slug)
        market_usd = MARKET_USD_BY_SLUG.get(_normal_name(name))
        if market_usd is not None:
            uncapped_uah = market_usd * USD_UAH_RATE
            price_uah = min(PRICE_CAP_UAH, int(round(uncapped_uah / 10) * 10))
            price_basis = "market_floor"
            market_ton = round(market_usd / 0.7559, 2)
            capped = uncapped_uah > PRICE_CAP_UAH
        else:
            # A few artwork files are not separately listed on the tracked NFT
            # markets. Keep them purchasable as cosmetics, but do not present a
            # made-up marketplace valuation as real NFT pricing.
            uncapped_uah = float(UNLISTED_VISUAL_PRICE_UAH)
            price_uah = UNLISTED_VISUAL_PRICE_UAH
            price_basis = "visual_only"
            market_ton = None
            capped = False
        if price_uah < 500:
            rarity = "common"
        elif price_uah < 3_000:
            rarity = "rare"
        elif price_uah < 15_000:
            rarity = "epic"
        else:
            rarity = "legendary"
        items.append({
            "key": hashlib.sha256(f"owerpass-gift:{slug}".encode()).hexdigest()[:24],
            "name": name,
            "emoji": "🎁",
            "stars": 0,
            "price": float(price_uah),
            "price_cents": int(price_uah * 100),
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
            "price_basis": price_basis,
            "market_priced": market_usd is not None,
            "market_floor_usd": market_usd,
            "market_floor_ton": market_ton,
            "market_price_uah_uncapped": round(uncapped_uah, 2),
            "price_capped": capped,
            "market_checked_at": MARKET_CHECKED_AT if market_usd is not None else None,
            "market_source": MARKET_SOURCE if market_usd is not None else None,
            "market_source_url": MARKET_SOURCE_URL if market_usd is not None else None,
        })
    return items
