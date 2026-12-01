<div align="center">

<img src="assets/icon.png" alt="Hikari" width="112" height="112" />

# Hikari

### Your whole lab bench in one desktop app.

Plan experiments, keep records, analyze results, and read the literature in one connected workspace.<br/>
**Records stored on your disk. Optional AI through Codex. No LLM API key required.**

<p>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-555?style=flat-square" alt="macOS | Windows" />
  <img src="https://img.shields.io/badge/data-on%20your%20disk-7C3AED?style=flat-square" alt="Data stored on your disk" />
  <img src="https://img.shields.io/badge/AI-optional-10A37F?style=flat-square" alt="Optional AI through Codex" />
  <img src="https://img.shields.io/npm/v/@hinashirosaki/hikari?style=flat-square&color=0EA5E9&label=version" alt="npm version" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="Apache-2.0 license" /></a>
</p>

<a href="https://hikari-lab-agent.com/"><b>Website</b></a> ·
<a href="#quick-start"><b>Install</b></a> ·
<a href="#workspaces"><b>Features</b></a> ·
<a href="#plugins-and-figura"><b>Figura & Plugins</b></a> ·
<a href="docs/getting-started/first-experiment.md"><b>15-min Tutorial</b></a> ·
<a href="https://github.com/HinaShirosaki/hikari-tutorial"><b>Illustrated Tutorials</b></a> ·
<a href="docs/guide/README.md"><b>Full Guide</b></a> ·
<a href="docs/README.md"><b>Contributor Docs</b></a>

</div>

<br/>

## Quick Start

**macOS**

```bash
curl -fsSL https://cdn.jsdelivr.net/npm/@hinashirosaki/hikari/install.sh | bash
```

**Windows (PowerShell)**

```powershell
iwr -useb https://cdn.jsdelivr.net/npm/@hinashirosaki/hikari/install.ps1 | iex
```

You do not need Node.js. The script opens a folder dialog so you can choose where Hikari goes, then installs `Hikari.app` there on macOS, or `Hikari\Hikari.exe` with Desktop and Start menu shortcuts on Windows. It downloads a checksummed app archive for your OS and CPU when available, and otherwise builds it locally with a private Node.js runtime. Hikari updates itself wherever you keep it. With Node.js 20+ and npm installed, `npx --yes @hinashirosaki/hikari@latest` builds locally into `./hikari-out/` using the release's locked dependencies.

Then open Hikari, click **Choose Folder**, and follow the **[15-minute first experiment tutorial](docs/getting-started/first-experiment.md)**.

You can use the notebook, inventories, sequence tools, plate analysis, and Gel without AI or a Hikari account. For AI features, sign in through **Settings → Codex**; see [AI setup and data](#ai-setup-and-data).

The [installation guide](docs/guide/README.md#install) covers the other options: running from source, installing from GitHub Packages, and letting a coding agent install it for you.

## Highlights

<table>
<tr>
<td width="33%" valign="top">

### 🔒 Your data stays yours

Records, PDFs, gels, plates, and sequences live in **a storage folder you choose**. Core lab work needs no Hikari account or hosted backend. Back up that folder to preserve your lab records.

</td>
<td width="33%" valign="top">

### 🧪 One app, whole bench

**Twelve built-in workspaces**, a bundled Gel plugin, and installable extensions cover experiment planning, record keeping, literature, inventories, and analysis.

</td>
<td width="33%" valign="top">

### 🔗 Everything connects

Keep **the protocol you ran, sample links, notes, tables, and linked Plate and Gel results** together. Notebook pages autosave, and editing a page's protocol copy preserves the library original.

</td>
</tr>
<tr>
<td width="33%" valign="top">

### 🤖 AI that knows your lab

Ask questions using **your notebook, protocols, samples, and papers**. Paper evidence cards show supporting excerpts, citations open source passages, and proposed protocol step edits show the original and replacement for review.

</td>
<td width="33%" valign="top">

### 🔑 Optional AI, familiar sign-in

AI features use the **signed-in Codex CLI**. Codex access and usage limits follow your account; no separate LLM API key is needed. Choose agent permissions from the chat composer.

</td>
<td width="33%" valign="top">

### 📊 Analysis built in

**DNA assembly and primer design**, a **Protein Builder**, plate assays with **curve fitting and layout exports**, gel **band quantification**, a colony counter, and eight bench calculators.

</td>
</tr>
</table>

## Workspaces

| Workspace | What you can do |
| --- | --- |
| **Home** | Keep timers, quick experiment logs, recent notebook notes, activity, passage reminders, incubation reminders, and suggested papers in view. |
| **Protocols** | Write structured methods with reusable placeholders and a compact library and viewer. Import or export JSON, export or print PDFs, and use AI to draft, polish, or propose changes to individual steps. |
| **Notebook** | Organize projects and experiment pages with autosave, editable protocol copies, sample links, notes, and attachments. Work with spreadsheet formulas, unit-aware columns, drag-fill, and the bench toolbox; review linked results inline and export pages to PDF. |
| **Papers** | Import or find PDFs, organize a project library, annotate passages, generate summaries, extract methods, and follow Agent citations back to highlighted source text. |
| **Samples** | Map samples to storage containers and wells, choose which sample fields appear in each well, and import or export CSV. |
| **Chemicals** | Track reagents, lots, locations, quantities, and inventory activity. |
| **Workflows** | Build reusable process graphs, link runs to projects, and follow step progress and the next experiment to record. |
| **Agent** | Work in named chat sessions or beside Notebook, Plate, and Papers. Search saved records, research papers, inspect evidence, and review protocol edits. |
| **DNA** | Annotate sequences, find ORFs and restriction sites, align sequencing reads, save PCR products and digests, manage primers, and plan cloning. Assemble fragments with inferred order and orientation from compatible ends or exact overlaps; build proteins from blocks and generate their DNA. |
| **Plate** | Edit wells directly, assign condition fields to row and column axes, plan dilutions, import results, apply formulas, fit curves, and format charts. Export layouts as CSV, PNG, or PDF, print them, and keep original and transformed plate CSVs beside the saved analysis. |
| **Tools** | Use eight bench calculators, including a serial dilution planner with a tube illustration, plus an image-based colony counter. |
| **Settings** | Choose storage, appearance, startup behavior, shared sample vocabularies, Codex settings, tool access, skills, and plugins. Download tutorials for offline reading. |
| **Gel · bundled plugin** | Open gel images, detect lanes, calibrate ladders, quantify bands, and export reports, CSV, PNG, or PowerPoint with an editable lane table. |

**[Tour every workspace in the full guide →](docs/guide/README.md#app-surface)**

## Notebook, protocols, and tables

Keep the instructions, values, calculations, and results of an experiment together on a page that saves as you work.

### Protocols you can reuse and adapt

The searchable protocol library has separate fields for purpose, materials, steps, and troubleshooting. Add preset or custom placeholders for values such as volume, temperature, time, or a sample, then fill them in for each experiment.

Each notebook page keeps its own protocol snapshot. **Edit page copy** opens a focused Name and Steps editor with **Cancel** and **Apply to this page** actions, preserving the original library protocol. Compact steps distinguish blank fields, suggested values, recorded values, and linked samples. Collapse the protocol to keep its name, step count, and entered values visible while you work on results.

### Spreadsheet tables for bench work

- **Multiple tables per page**, with column letters, row numbers, resizable columns, and horizontal scrolling for wide sheets.
- **Cell formulas and references**: click cells to insert references while editing a formula; reopen a calculated cell to edit its formula. Missing inputs and calculation errors remain visible.
- **Select and fill**: select a range and drag to repeat its values or extend formulas, with relative cell references adjusted for the destination.
- **Units in column headers**: change a supported unit to convert existing values. Entering `5 uL` in an `mL` column records `0.005`, preserving the quantity.
- **Calculations beside the record**: add molarity tables, prepare buffers and fixed-volume reactions, and keep their outputs on the notebook page. Markdown tables in Notes have a rendered preview and an **Edit Markdown** action.

### A clearer page layout

The page header keeps the title, planned or executed state, and save status together, with compact action buttons and a menu for additional actions. Notes expand as you type, and the labelled **Bench toolbox** keeps calculations and linked-work actions close by.

Protocol steps use tighter spacing and inline value controls. Linked Gel, Plate, dilution, and chart results appear as titled sections. Result and Notes tables use subdued headers and light row dividers, while attachments put image previews and file links on separate rows. These layout changes make instructions and results easier to scan through a long experiment record.

## See it in action

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/notebook-entry.png" alt="Notebook page with the protocol that was run and a result table" /><br/>
<b>Notebook</b>: autosaved pages with editable protocol copies, spreadsheet tables, and inline results
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/sequence-detail.png" alt="Annotated sequence in the Sequence Viewer" /><br/>
<b>DNA</b>: annotation, restriction sites, alignment, assembly, and cloning design
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/assay-layout.png" alt="24-well plate layout with a two-sample dilution series" /><br/>
<b>Plate</b>: editable well layouts, spreadsheet formulas, curve fitting, and exports
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/gel-analysis.png" alt="Gel analysis with detected lanes and an intensity trace" /><br/>
<b>Gel</b>: lane detection, ladder calibration, and band quantification
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/papers-viewer.png" alt="Papers PDF viewer with a teaching paper open" /><br/>
<b>Papers</b>: a PDF library with annotations, summaries, methods, and citation navigation
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/agent-chat.png" alt="Agent chat rail beside a notebook page" /><br/>
<b>Agent</b>: a chat rail with record lookup, paper evidence, and reviewed protocol edits
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<img src="docs/screenshots/home.png" alt="Home dashboard with timers, notes, and reminders" /><br/>
<b>Home</b>: a bench dashboard with timers, quick notes, an activity heatmap, and passage and incubation reminders
</td>
</tr>
</table>

<sub>All screenshots use fictional demonstration data. See the <a href="docs/screenshots/README.md">capture notes</a>.</sub>

## Plugins and Figura

Add workspaces and bench tools from **Settings → Plugins**. Paste a public repository URL into **Install from GitHub**, review the requested access, turn the plugin on, and reload Hikari. Git is not required. You can also use **Add Plugin Folder** for a local copy. Plugins run in a sandbox and declare the host capabilities they need.

**[Figura](https://github.com/HinaShirosaki/Figura) is Hikari's scientific illustration plugin**, installed separately. Start from a description, a saved protocol, or selected paper text, then refine the figure with Codex. Keep artwork, images, and labels as separate editable layers; group and reorder them, reuse described assets, and export SVG, PNG, or PowerPoint with editable labels. Optional image generation runs through Codex.

To install Figura, paste `https://github.com/HinaShirosaki/Figura` into the GitHub plugin installer. After enabling it and reloading, open **More → Figura**. See the [Figura guide](https://github.com/HinaShirosaki/Figura/blob/main/USER_GUIDE.md) for its editing tools and exports.

Build your own extension with the [plugin quickstart](docs/plugins/quickstart.md), [host API](docs/plugins/plugin-api.md), and [GitHub installation guide](docs/plugins/github-installation.md).

## AI setup and data

1. Open **Settings → Codex**, set up the Codex CLI if needed, and sign in.
2. Choose an available model and reasoning effort. **Settings → Tool access** controls which Hikari tools the assistant can call.
3. In the Agent composer, choose **Read Only**, **Workspace**, **Auto Review**, or **Full Access** to control Codex's file and network permissions. Hikari's protocol edit proposals still require review before they are applied.

AI can look up saved records, help prepare notebook pages and protocols, research literature with evidence cards, and work alongside your open experiment or analysis. Citations to saved protocols and notebook pages open their source records; paper citations open the supporting passage. You can also connect the separate Codex Desktop app through **Settings → Codex → Connect Codex Desktop** to use Hikari's tools while Hikari is open.

**Your lab records are stored on disk; AI processing is online.** Prompts and the record or paper content used for an AI request are sent through Codex to OpenAI. Literature searches and downloads also use the network. See the [AI setup guide](docs/guide/README.md#ai-and-agent-setup) and [storage reference](docs/guide/README.md#data-and-storage) for details.

## Learn more

| Where to go | What you will find |
| --- | --- |
| 📖 **[Full guide](docs/guide/README.md)** | Every workspace, AI setup, data and storage, and development |
| 🎓 **[First experiment tutorial](docs/getting-started/first-experiment.md)** | Go from an empty folder to a saved result in 15 minutes |
| 📚 **[Illustrated tutorials](https://github.com/HinaShirosaki/hikari-tutorial)** | Eleven chapters, one per workspace, with annotated screenshots; `Settings > Tutorial` downloads them for offline reading |
| 🏗️ **[Architecture](Architecture.md)** | How the app fits together |
| 🧩 **[Plugins](docs/plugins/README.md)** | Build, share, and install sandboxed workspaces and tools |
| 🎨 **[Figura](https://github.com/HinaShirosaki/Figura)** | Install the scientific illustration plugin and learn its editable figure workflow |
| 🛠️ **[Contributor docs](docs/README.md)** | Internal docs for working on the codebase |

## Disclaimer

Hikari is a research tool provided **as is, without warranty of any kind**. It is not a validated or regulated system (for example, it is not GLP, GMP, or 21 CFR Part 11 compliant) and is not intended for clinical or diagnostic use. Check calculator results, curve fits, band quantification, and anything the AI assistant drafts before you rely on them. You are responsible for backing up your data folder.

The AI assistant runs on OpenAI models through the Codex CLI, so OpenAI's usage policies and safety systems apply. Those safeguards can refuse or cut short biology-related requests, including routine lab work, for example anything involving pathogens, toxins, or some molecular biology techniques. Hikari cannot override these refusals. Every workspace still works without the AI.

Hikari is an independent project and is not affiliated with or endorsed by OpenAI. ChatGPT and Codex are trademarks of their respective owners.

## License

[Apache-2.0](LICENSE). Bundled third-party components are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
