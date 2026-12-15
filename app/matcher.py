import re
from app.data import CATEGORIES, COUNTRY_KEYWORDS

def detect_category(text, enabled):
    t = text.lower()
    for key, (label, words) in CATEGORIES.items():
        if enabled.get(key, True) and any(w in t for w in words):
            return label
    return None

def detect_country(text):
    t = text.lower()
    for country, words in COUNTRY_KEYWORDS.items():
        if any(w in t for w in words):
            return country
    return "Не определена"

def looks_like_request(text):
    t = text.lower()
    cues = ["ищу", "нужен", "нужна", "требуется", "закажу", "заказ", "кто сделает",
            "кто может", "оплата", "бюджет", "разработчик", "исполнителя"]
    return any(x in t for x in cues)

def extract_budget(text):
    # Heuristic only: does not convert currencies or guess missing budgets.
    patterns = [
        r'(\d[\d\s.,]{2,})\s*(грн|uah|₴|руб|руб\.|rub|₽|usd|\$|usdt|eur|€|pln|zł)',
        r'(бюджет|бюджет до|до)\s*[:\-]?\s*(\d[\d\s.,]*)'
    ]
    for p in patterns:
        m = re.search(p, text.lower())
        if m:
            return m.group(0).strip()
    return "Не указан"
