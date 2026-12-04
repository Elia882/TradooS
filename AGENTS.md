# AI Agent Guide (`AGENTS.md`)

Welcome! Before working in this repository, read and use the project skills installed under `.agents/skills/`.

## Installed Skills

1. **Graphify** — [`.agents/skills/graphify/SKILL.md`](.agents/skills/graphify/SKILL.md)
   - **What it does**: Converts code, docs, configs, PDFs, and images into a queryable knowledge graph (`graphify-out/`) with community detection and audit trails.
   - **When to use**: When exploring codebase architecture, tracing cross-file relationships, or querying existing graph context (`graphify-out/graph.json`) instead of reading raw files repeatedly.
   - **Trigger**: `/graphify` or any codebase-mapping / architecture-discovery task.

2. **Ponytail** — [`.agents/skills/ponytail/SKILL.md`](.agents/skills/ponytail/SKILL.md)
   - **What it does**: "Lazy senior dev" mode — delivers the smallest complete change that fully solves the task without over-engineering, unnecessary abstractions, or extra dependencies.
   - **Companion skills**:
     - [`.agents/skills/ponytail-review/SKILL.md`](.agents/skills/ponytail-review/SKILL.md) — Review diffs for bloat and missing edge cases.
     - [`.agents/skills/ponytail-audit/SKILL.md`](.agents/skills/ponytail-audit/SKILL.md) — Audit existing code for unnecessary complexity.
     - [`.agents/skills/ponytail-debt/SKILL.md`](.agents/skills/ponytail-debt/SKILL.md) — Identify and pay down technical debt.
     - [`.agents/skills/ponytail-gain/SKILL.md`](.agents/skills/ponytail-gain/SKILL.md) — Measure code/complexity reduction.
     - [`.agents/skills/ponytail-help/SKILL.md`](.agents/skills/ponytail-help/SKILL.md) — Quick reference for Ponytail commands and levels (`lite`, `full`, `ultra`, `off`).
   - **When to use**: On all coding tasks (writing, fixing, refactoring, reviewing, choosing dependencies).

3. **Caveman Compression** — [`.agents/skills/caveman-compression/SKILL.md`](.agents/skills/caveman-compression/SKILL.md)
   - **What it does**: Lossless semantic compression for LLM contexts — strips predictable grammar and filler while preserving 100% of facts, numbers, technical terms, and constraints.
   - **References**:
     - [`.agents/skills/caveman-compression/references/compression.txt`](.agents/skills/caveman-compression/references/compression.txt)
     - [`.agents/skills/caveman-compression/references/decompression.txt`](.agents/skills/caveman-compression/references/decompression.txt)
     - [`.agents/skills/caveman-compression/references/SPEC.md`](.agents/skills/caveman-compression/references/SPEC.md)
   - **When to use**: When compressing prompts, context documents, notes, or summaries to save tokens, or when decompressing caveman-compressed text.

## Workflow Expectations for AI Agents

- **Explore smartly**: Check if `graphify-out/` exists or run `/graphify` when you need a structural overview of the codebase.
- **Keep changes minimal and complete**: Follow `ponytail` principles — reuse existing helpers/patterns, avoid speculative abstractions, and verify edge cases/tests.
- **Compress context when helpful**: Use `caveman-compression` when asked to compact context, prompts, or documentation without losing technical precision.
