# Sample knowledge

The chat agent's first knowledge pages, copied into Mastra Knowledge (scope
`org:chat-kit`) when the server boots. Each markdown file here becomes one page, at its path without
`.md`: `guides/tool-approvals.md` is `org:chat-kit#guides/tool-approvals`. The page name is
the frontmatter `name`, else the first `# heading`, else the file name; a frontmatter
`description` becomes the page description.

Each file is copied once. After that the page in the database is the real one: change or
delete it on the knowledge map (`/knowledge`) or through the agent, not here. A new file is
copied at the next start. `README.md` files (like this one) are skipped. Point `KNOWLEDGE_DIR` at your own folder to replace
these samples.
