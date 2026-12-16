# Projects, folders and files

Research lives in files: literature to read, drafts to revise, data and analysis scripts, and the summaries and pages Alt generates. This page covers which folders Alt can read and write, how to hand it files, and how to read and revise what it produces in the right pane.

## Projects and standalone conversations

A conversation can belong to a project or to none.

- **Project**: has its own name and a "main folder", plus any number of "companion folders". Conversations in the project can read and write these folders and see the project instructions inside.
- **Standalone conversation**: belongs to no project and uses a folder the app prepares for it (under `workspace/` in the session folder). Going without a project is often deliberate: thinking from the question itself, without the project's background pressing in.

When starting a conversation, pick the main folder above the composer. Choosing a project's main folder makes the conversation belong to that project.

## Managing projects and folders

Managed under Settings → Projects & Folders, or from a project's menu in the left rail ("Manage folders in this project").

- **Rename**: the project name defaults to the main folder's name and can be changed.
- **Change the main folder**: every conversation in the project moves to the new main folder. If any of them is running, the change is refused and nothing is written.
- **Companion folders**: e.g. a reference library or data directory; once added, every conversation in the project can read and write them.
- **Global folders**: set per folder to one of three access levels: "Assets index only" (scanned by Assets → Process & plan records only, not visible to agents), "Read only" (default; readable by every conversation), or "Read & write" (readable and editable by every conversation).

Changes to these folders apply to already-open conversations immediately.

If the main folder is missing on disk, the project stays listed with "Main folder is missing; change its location", and no new conversation can start in it until fixed.

## Project instructions (AGENTS.md)

Put an `AGENTS.md` in the project's main folder with the project's background, conventions, and requirements; every conversation in the project reads it on open. `CLAUDE.md` works the same way.

Reading rules:

- The main folder's copy and copies in its parent folders are all read.
- A companion folder contributes only its own root copy.
- Instructions are read when the conversation opens. After an edit, an already-open conversation must be reopened to see the new content.

These instructions are requests the model follows, but they are not enforced. When something must absolutely never happen, use permissions — see Permissions and safety.

## Handing files to Alt

- **Paperclip or paste**: copies the file into the conversation's folder, preserving the original format. Images can be pasted directly.
- **Drop onto the window** (desktop): links the original file without copying, in project and standalone conversations alike.
- **Just name the path**: when the file lives in a project or global folder, tell Alt its name or path.

Attaching never converts. When Alt needs to read a PDF, Word, PowerPoint, or Excel file, it uses the document-conversion skill to turn it into text, leaving the original untouched.

## Files and changes in the right pane

The right pane has three file lists:

- **"Files"**: the folders this conversation can reach, as a file tree. Filterable, sortable by name or "Recently modified". You can browse the chosen project's files before the first message is sent.
- **"Open files"**: files opened from the tree, from "Changes", or from links in the conversation are collected here. Keep several open at once and switch among them; each stays where you left it. When you need to read a few datasets or papers side by side, this is the place.
- **"Changes"**: every file this conversation and its branches and subagents have written. Sort by folder, recently modified, by agent, or by name; filter to a single agent. Files produced via the command line are not listed; a line below the list says so.

When several agents work at once, "Changes" is the fastest place to find their outputs.

## Reading and editing in the right pane

Click a file and it opens in the right pane.

- **Markdown**: rendered by default; switch to "Diff", "Source", or "Edit".
- **CSV/TSV**: displayed directly as a table you can read as data, no conversion needed.
- **Web pages**: rendered in the pane, with their buttons and forms working.
- **Other text files**: shown as source; files Alt changed have a "Diff".

Text files can be edited right in the pane without folder, extension, or conversation-permission restrictions. Auto-save kicks in about a second after typing stops; Ctrl/Cmd+S works too. If the file changed elsewhere since, saving offers "Discard", "Save a copy", or "Overwrite". Files kept hidden from the agent (such as `.env` or credential files) remain readable and editable for you with a quiet note at the top.

The file tree also handles tidying directly: "New note" creates an empty Markdown file to start writing; "Rename" changes a file's name; deletion moves the file or folder to the system Trash, where it can be recovered.

## Assets Center

Click **Assets** in the top-left card of the left rail (or "Or browse plans & conversation files…" on a new chat) to switch into Assets. The left rail switches to Assets navigation, the work area opens at full width, and clicking any file opens the standard file reader/editor on the right on demand (close with `×` to return to the full-width list).

Assets collects work artifacts that span conversations and projects:

- **Process & plan records**: indexes `.md` and `.txt` plans, roadmaps, reconstructions, reflections, and handoffs across your projects, global folders (including "Assets index only" global folders), and conversation workspaces, grouped by project/folder by default. Use "Matching rules" to adjust keywords and regular expressions (or click "Ask Alt to help with rules"), configure scan folders under Settings → Projects & folders, and ignore individual files or folders on demand.
- **Conversation files**: all products and attachments from live, trashed, or permanently deleted conversations.

## Having Alt put things in the right pane

File links in Alt's replies open in the right pane on click. So when you want something easy to look at, just ask Alt to write it as a file. For example:

- A Markdown page explaining a set of concepts, to read and question in the pane;
- A web page comparing several options, opened in the pane;
- An analysis result charted and embedded in Markdown, seen together with the text.

Discussions of methods or theory keep producing strings of unfamiliar concepts. Left unexamined, they cause misunderstandings later. Have Alt — or a subagent — organize them into a file and keep discussing with it open in the pane.

A few other content types also open there:

- Local web services Alt starts (`localhost` links) open as interactive pages;
- Flowcharts and mind maps in a conversation open with "View diagram" for zoom and drag;
- Images.

Other URLs open in the system browser.
