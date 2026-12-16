"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.maskMatches = maskMatches;
function maskMatches(content, matches) {
    if (matches.length === 0)
        return { sanitizedContent: content, replacedCount: 0, accepted: [] };
    // Sort by start asc; for equal starts prefer higher-precedence (lower priority
    // number); then longer span first.
    const sorted = [...matches].sort((a, b) => {
        if (a.start !== b.start)
            return a.start - b.start;
        if (a.priority !== b.priority)
            return a.priority - b.priority;
        return b.end - a.end;
    });
    // Greedily accept non-overlapping spans.
    const accepted = [];
    let lastEnd = -1;
    for (const m of sorted) {
        if (m.start >= lastEnd) {
            accepted.push(m);
            lastEnd = m.end;
        }
    }
    let out = '';
    let cursor = 0;
    for (const m of accepted) {
        out += content.slice(cursor, m.start) + m.replacement;
        cursor = m.end;
    }
    out += content.slice(cursor);
    return { sanitizedContent: out, replacedCount: accepted.length, accepted };
}
//# sourceMappingURL=masking.service.js.map