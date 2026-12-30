"""Retrieve the opening passage of explicitly referenced sections in one contract."""

import re
from collections import deque
from functools import cached_property

from .retrieval import HEADING, passages
from .security import INJECTION

REFERENCE = re.compile(
    r"\b(?:section|clause|article)[ \t]+(\d+(?:\.\d+)*(?:\([a-z0-9]+\))*)(?![\w(]|\.\d)",
    re.IGNORECASE,
)
QUALIFIER = re.compile(r"\s+(?:of|in|under)\b", re.IGNORECASE)
INTERNAL = re.compile(r"\s+(?:of|in|under)\s+this\s+(?:agreement|contract)\b", re.IGNORECASE)
MAX_LINKS = 3
MAX_HOPS = 2


def references(text):
    # A printed heading identifies the source. Only scan its body and title for links.
    body = HEADING.sub("", text)
    for match in REFERENCE.finditer(body):
        if QUALIFIER.match(body, match.end()) and not INTERNAL.match(body, match.end()):
            continue
        yield match[1].lower()


class ClauseLinks:
    def __init__(self, doc):
        self.doc = doc
        self.added = set()

    @cached_property
    def sections(self):
        first = {}
        for p in passages(self.doc):
            if p.section and HEADING.match(self.doc.text, p.start):
                key = p.section.lower()
                # A repeated heading (e.g. in a schedule) has no unique local target.
                first[key] = None if key in first else p
        return first

    def follow(self, seeds, known):
        queue = deque((p, 0) for p in seeds)
        visited = set(known)
        visited.update(p.id for p in seeds)
        while queue and len(self.added) < MAX_LINKS:
            source, depth = queue.popleft()
            for key in references(source.text):
                target = self.sections.get(key)
                if not target or target.id in visited or target.id in self.added:
                    continue
                visited.add(target.id)
                if INJECTION.search(target.text):
                    continue
                self.added.add(target.id)
                yield source, target
                if len(self.added) == MAX_LINKS:
                    return
                if depth + 1 < MAX_HOPS:
                    queue.append((target, depth + 1))
