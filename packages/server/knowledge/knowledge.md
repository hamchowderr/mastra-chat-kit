---
description: How the chat kit's knowledge base is filled, searched and edited.
---
# Knowledge

The chat agent's knowledge base is Mastra Knowledge: markdown pages stored in the database next
to memory, in the `org:chat-kit` scope.

- **Search and read**: the agent calls `knowledge_search`, then `knowledge_read` for the
  full page, and cites the page it used. Search blends keyword and semantic matches.
- **Write**: asked to remember a fact, the agent adds a note with `knowledge_note` or a
  page with `knowledge_page`. Notes and edits ask for approval first.
- **Folder**: at boot the server copies each new file of the `KNOWLEDGE_DIR` folder into the
  scope, once. After that the page in the database is the real one: change it there.
- **Edit**: people change a page on the knowledge map (`/knowledge`).
- **Browse**: Studio's Knowledge page shows the tree, the graph and search.

The research specialist gets the read tools only.
