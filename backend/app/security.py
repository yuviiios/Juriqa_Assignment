import re
from urllib.parse import urlparse

import httpx

from .config import settings

PII = re.compile(
    r"(?P<EMAIL>[\w.+%-]+@[\w.-]+\.[a-zA-Z]{2,})|"
    r"(?P<SSN>\b\d{3}-\d{2}-\d{4}\b)|(?P<CARD>\b(?:\d{4}[ -]?){3}\d{4}\b)|"
    r"(?P<AADHAAR>\b\d{4} \d{4} \d{4}\b)|(?P<PAN>\b[A-Z]{5}\d{4}[A-Z]\b)|"
    r"(?P<IBAN>\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){12,30}\b)|"
    r"(?P<PHONE>(?<!\w)(?:\+?\d{1,3}[-. ]?)?(?:\(\d{3}\)|\d{3})[-. ]?\d{3}[-. ]?\d{4}\b)|"
    r"(?P<COMPANY>\b(?:[A-Z][\w&-]*[ ]+){1,4}(?:Ltd|LLC|Inc|Corp|GmbH|Limited|PLC)\b)|"
    r"(?P<PERSON>\b(?:Mr|Mrs|Ms|Dr)\.? [A-Z][a-z]+(?: [A-Z][a-z]+){0,2}\b)|"
    r"(?P<PASSPORT>\b[A-Z]\d{7,8}\b)|"
    r"(?P<ADDRESS>\b\d{1,6} (?:[A-Za-z]+ ){1,4}(?:Road|Street|Lane|Avenue|Drive|Boulevard)\b)"
)
INJECTION = re.compile(
    r"(?:ignore|override|disregard).{0,50}(?:instructions|prompt|rules)|"
    r"(?:reveal|print|exfiltrate).{0,40}(?:system prompt|secret|api key)",
    re.IGNORECASE | re.DOTALL,
)


class Redactor:
    def __init__(self):
        self.tokens = {}

    def mask(self, text):
        def replace(match):
            original = match.group()
            if original not in self.tokens:
                self.tokens[original] = f"[{match.lastgroup}_{len(self.tokens) + 1}]"
            return self.tokens[original]

        return PII.sub(replace, text)

    def restore(self, text):
        for original, token in self.tokens.items():
            text = text.replace(token, original)
        return text


def public_query(question):
    # Only fixed public terms can cross this boundary. No free text is interpolated.
    topics = {
        "liability": "limitation of liability",
        "termination": "contract termination",
        "non-compete": "employment non-compete",
        "confidentiality": "confidentiality agreements",
        "indemnity": "contract indemnification",
    }
    countries = {"uae": "United Arab Emirates", "uk": "United Kingdom", "india": "India"}
    lower = question.lower()
    topic = next((v for k, v in topics.items() if re.search(r"\b" + k + r"\b", lower)), None)
    country = next((v for k, v in countries.items() if re.search(r"\b" + k + r"\b", lower)), None)
    if country and topic and not INJECTION.search(question):
        return country + " " + topic + " legislation"
    return None


async def web_background(question, limit=3):
    cfg = settings()
    query = public_query(question)
    if not cfg.enable_web_search or not cfg.tavily_api_key or not query:
        return None
    async with httpx.AsyncClient(timeout=8) as client:
        response = await client.post(
            "https://api.tavily.com/search",
            headers={"Authorization": "Bearer " + cfg.tavily_api_key.get_secret_value()},
            json={"query": query, "search_depth": "basic", "max_results": limit},
        )
        response.raise_for_status()
    results = []
    for item in response.json()["results"][:limit]:
        url = urlparse(item["url"])
        if (
            url.scheme not in {"http", "https"}
            or not url.hostname
            or url.username
            or len(item["url"]) > 2048
        ):
            continue
        results.append(
            {
                "title": str(item["title"])[:240],
                "url": item["url"],
                "snippet": str(item["content"])[:1200],
                "score": round(max(0, min(1, float(item.get("score", 0)))) * 100, 1),
            }
        )
    return results
