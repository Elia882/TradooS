---
name: caveman-compression
description: >-
  Lossless semantic compression for LLM contexts, prompts, notes, and docs.
  Strips predictable grammar and filler while preserving all facts, numbers,
  constraints, and technical terms. Use when the user asks to compress text,
  reduce token usage, write in caveman style, or decompress caveman text.
---

# Caveman Compression

Lossless semantic compression: strip grammar, keep facts, save tokens.

## When to Use

- Compressing verbose prompts, system instructions, context files, or notes to reduce token usage.
- Summarizing technical context without losing facts, numbers, constraints, or domain terms.
- Decompressing caveman-compressed text back into fluent English.

## Compression Rules

1. **Sentence atomicity**: One atomic fact, action, constraint, or step per sentence.
2. **Short sentences**: Aim for 2–5 words per sentence (up to 6–7 only when needed to preserve a constraint).
3. **Remove predictable scaffolding**:
   - Articles: `a`, `an`, `the`
   - Auxiliary verbs: `is`, `are`, `was`, `were`, `am`, `be`, `been`, `being`, `have`, `has`, `had`, `do`, `does`, `did`
   - Pure intensifiers: `very`, `quite`, `rather`, `somewhat`, `really`, `extremely`
   - Redundant connectives (`because`, `therefore`, `however`, `in order to`, `although`) — express cause/effect via sequential sentences.
   - Grammatical prepositions (`of`, `for`, `to`, `in`, `on`, `at`) when meaning stays unambiguous.
4. **Always keep**:
   - All nouns, main verbs, meaningful adjectives, numbers, quantifiers (`at least`, `more than`), and negations (`not`, `no`, `never`, `without`).
   - Technical terms, identifiers, file paths, complexity bounds, and constraints.
   - Relationship-defining prepositions (`from`, `with`, `without`).
5. **Active voice & present tense** unless temporal distinction is critical.

## Example

- **Normal**: "In order to optimize the database query performance, we should consider implementing an index on the frequently accessed columns."
- **Caveman**: "Need fast queries. Check frequently accessed columns. Add index those columns."

## References

- Full compression prompt template: [compression.txt](./references/compression.txt)
- Full decompression prompt template: [decompression.txt](./references/decompression.txt)
- Complete specification: [SPEC.md](./references/SPEC.md)
