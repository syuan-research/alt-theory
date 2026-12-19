# Alt Theory

[![Release](https://img.shields.io/github/v/release/syuan-research/alt-theory?include_prereleases&label=Release)](https://github.com/syuan-research/alt-theory/releases)
[![License](https://img.shields.io/badge/License-MIT%20%2B%20CC%20BY%204.0-59636e)](LICENSE.md)
[![Windows x64](https://img.shields.io/badge/Windows-x64-59636e?logo=windows11&logoColor=white)](https://github.com/syuan-research/alt-theory/releases)
[![macOS Apple Silicon](https://img.shields.io/badge/macOS-Apple%20Silicon-59636e?logo=apple&logoColor=white)](https://github.com/syuan-research/alt-theory/releases)

[English](README.md) · [简体中文](README.zh-Hans.md) · **繁體中文（香港）**

> 「效率是把事情做對，有效性是做對的事情。」
> — Peter Drucker

**Alt Theory 是一款面向社會科學研究與嚴肅知識工作的免費桌面 AI 工作台。**

隨着 AI 代理的執行速度愈來愈快、成文愈來愈流暢，真正的難點已經不在速度，而在如何把研究者自己的理解和判斷留在中心，分清哪些不確定性需要靠證據核實，哪些要隨項目階段持續跟進，哪些又恰恰是新問題與新理論的起點。

Alt Theory 建基於 [Pi 編碼代理運行環境](https://pi.dev)，可以同時連接多家廠商的模型，直接讀寫本機項目資料夾中的文獻、數據腳本與文稿。在代理能力之外，它內置了面向研究協作的系統原則、可複用的提示詞與技能、可供人直接閱讀的本地知識庫，以及專門為分叉比較、批註改稿和跨周延續設計的桌面介面。

![Alt Theory 主介面](docs/assets/readme/alt-theory-main.png)

## 解決哪些實際問題

Alt Theory 針對的是研究者長期使用 AI 時反覆碰到的幾處瓶頸：

- **單一模型容易過早收斂**：守着一個模型討論，開放性問題很快會被收窄成一個單薄結論。在 Alt Theory 中，可以隨時切換模型、把原訊息編輯成對照版本並列運行、分叉探索多條路線，或者用 `/btw` 單獨追問支線問題而不打斷主線。
- **聊天與本地檔案脫節**：不必在網頁中反覆上傳檔案、下載結果和重述背景。應用直接面向本機項目資料夾工作，右欄集中了檔案樹、多分頁閱讀器、互動式 HTML 與 CSV/TSV 表格預覽，支援在 Markdown 草稿中直接寫行內括號批註後交由代理修改。
- **隱含約束容易遺失，上下文愈聊愈偏**：透過內置原則（Soul）、整場常駐的「角色」、按需載入的「技能」以及輸入框上方的「引導」欄，先對齊目標和假設再推進，減少模型照着字面意思一路跑偏的情況。
- **壓縮之後或隔周回來容易從頭開始**：把高噪音的文獻檢索和腳本運行分派給子代理，推遲主對話觸發上下文壓縮。壓縮前的原始訊息可隨時回讀，「收藏夾」留住關鍵解釋與取捨，「產物中心」跨項目彙總計畫與過程記錄，新開對話也能迅速銜接原有脈絡。
- **防範理解債**：產出愈快、匯報愈窄，人愈容易說不清結論背後的依據與前提。Alt Theory 降低了核對證據、用可讀文獻總結篩選核心原文以及在 `/btw` 中隨時質疑追問的門檻。

## 核心能力

### 多線探索與多模型配合

| 功能 | 用途 |
|---|---|
| **編輯並比較 / 分叉** | 保留原有回覆不動，換一種提問角度或換一個模型並列對照 |
| **子代理（低 / 中 / 高三檔）** | 獨立審稿、並行查資料或運行 R/Python 腳本，不佔滿主對話上下文 |
| **跨對話交流與拖入** | 把另一條對話中有價值的要點送回主線、交接前序工作，或把專職對話拖進目前輸入框請教 |
| **工作位與 `/btw`** | 把正在推進的幾條對話留在左欄頂部，其餘清單自動變淡，臨時插曲在旁側解決不佔清單 |

![切換模型、分叉比較與跨對話交流流程](docs/zh-Hans/assets/multi-model-actions.png)

### 項目檔案、右欄工作區與可見權限

- **命名項目與全域資料夾**：每個項目綁定一個主資料夾與若干配套資料夾。跨項目資料可在「全域資料夾」中按需設為「僅產物中心索引」、「對話只讀」或「對話可讀寫」。
- **右欄工作區**：集中管理「檔案」、「打開的檔案」多分頁、按代理歸類的「更改」、「相關對話」與「收藏夾」。你在右欄親自編輯任意文字檔案，不受代理側權限邊界限制。
- **四檔權限與刪除保護**：輸入框旁可隨時切換「只讀」、「用戶批准」、「智能審批」（預設）與「完全存取」，並對主目錄、桌面、文件及項目根目錄等關鍵路徑提供程式級刪除保護。

### 固定常用做法：提示詞、技能、角色與知識庫

- **常用提示詞與引導欄**：從任意已發訊息、收藏夾條目或右欄 `.md` 檔案點擊「存為提示詞」（也可請 Alt 精簡為通用版本），或直接將 `.md` / `.txt` 檔案拖到輸入框上方的單行或兩行「引導」欄，點擊即可原樣隨本輪訊息發出。
- **內置與個人技能**：內置面向研究協作、對齊與寫作的技能（`adaptive-aligning`、`show-working-understanding`、`clear-misunderstanding`、`adaptive-planning`、`readable-prose`、`academic-writing`、`prompt-and-skill-writing`、`knowledge-base`、`doc-convert`、`alt-theory-help` 等）。支援只讀掃描本機其他工具的技能目錄，並在設定頁右側直接檢視和編輯個人技能。
- **角色（Role）**：當整條對話都需要保持統一的互動立場、輸出解釋習慣或預設技能搭配時，可按對話選用或自訂角色。
- **可讀的本地知識庫**：透過內置的 `knowledge-base` 技能，將論文整理為保留核心發現、方法細節、省略說明與原文連結的 Markdown 總結（篇幅約壓縮至原文八分之一），存放在便於分享的普通資料夾中。

### 跨天累積與跨工具延續

- **產物中心**：集中檢視按項目分組的「計畫與過程記錄」（彙總 `.md` / `.txt` 計畫、路線圖、復盤與重構記錄，支援自訂匹配規則與讓代理協助編寫規則）和全部「對話檔案」，點選即可在右側展開預覽與編輯。
- **收藏夾與閱讀標註**：收藏關鍵訊息或劃選文字加上備註和多選標籤，可直接把單條或整組收藏拖進新對話引用、匯成附有原文連結的 Markdown 筆記，或讓代理以低上下文開銷直接讀取。
- **跨工具匯入**：支援從 Codex、Claude Code、Antigravity、OpenCode、MiniMax Code、Pi Coding Agent、Grok Build 與 DeepSeek Harness 只讀匯入已有對話，包括受支援的歷史記錄、壓縮斷點、圖片與工具調用記錄。

![產物中心的計畫與過程記錄清單及右側預覽](docs/zh-Hans/assets/assets-center.png)

## 適用人群

Alt Theory 首先面向社會科學領域的學生與研究者，涵蓋選題構思、理論與方法討論、文獻整理、R/Python 數據分析、文稿修改和審稿回覆，同樣適用於需要結合大量材料並反覆判斷的其他知識工作。

不需要具備 Agent 工具經驗。如果初期只想圍繞問題討論和做記錄，把權限設為「只讀」即可。熟悉 Agent 工具的用戶可以直接接入現有項目目錄、掃描本機技能資料夾，並匯入其他工具中尚未結束的對話繼續推進。

## 一個隨 AI 演進的研究產品

Alt Theory 從社會科學研究者的視角出發，並隨着 AI 能力的變化持續演進。它長期關注的問題一直沒有變，那就是當 AI 承擔愈來愈多研究執行甚至部分探索工作時，研究者如何繼續主導問題、運用判斷、發展理論，並保存各自領域的知識傳統。

這種連續性也體現在產品自身的演進路徑上。2025 年，它最初只是一個環境心理學知識庫，以及用於理論創新討論的思考夥伴。2026 年，隨着代理開始能夠直接操作本地檔案與研究工具，Alt Theory 擴展為支援連續研究循環的桌面工作台，讓研究者可以在同一個視窗裡理解問題、處理證據與檔案、分叉探索不同方向，並在不遺失脈絡的前提下回到主線。

到了近期，隨着模型與多代理執行愈來愈快、自主性愈來愈強，產品的重心又往前推了一步，轉向幫助研究者在壓縮和跨周工作後保住已經對齊的判斷，把日常規範整理為可複用的提示詞、技能與可讀知識庫，並防範順滑產出背後的理解債。介面與具體做法還會隨模型能力繼續調整，但背後關心的問題始終未變。

## 下載與啟動

Alt Theory 是面向 Windows x64 和 macOS Apple Silicon 的免費桌面應用，無需安裝 Node.js 或指令列工具。模型費用由你所連接的服務商按其訂閱或 API 規則直接結算。

| 平台 | 狀態 |
|---|---|
| Windows x64 | **[下載最新版本](https://github.com/syuan-research/alt-theory/releases)** |
| macOS Apple Silicon | **[下載最新版本](https://github.com/syuan-research/alt-theory/releases)** |
| Linux、Intel Mac 與其他架構 | 目前暫不支援 |

### Windows x64

1. 前往 [GitHub 發佈頁](https://github.com/syuan-research/alt-theory/releases) 下載 Windows 壓縮包。
2. 完整解壓 `AltTheory` 資料夾（免安裝綠色目錄，若解壓觸及路徑長度上限，請換用較短路徑，例如 `D:\Apps\AltTheory`）。
3. 運行資料夾內的 `AltTheory.exe`。

目前版本尚未進行代碼簽署。若 Windows SmartScreen 彈出未知應用提示，請確認檔案來自本倉庫發佈頁（頁面附有 SHA-256 校驗值），隨後點擊「更多資訊 → 仍要執行」。

### macOS（Apple Silicon）

1. 前往 [GitHub 發佈頁](https://github.com/syuan-research/alt-theory/releases) 下載 macOS 壓縮包。
2. 在「下載」目錄中完整解壓 `AltTheory` 資料夾（內含 `AltTheory.app` 與 `Fix-Open.command`）。
3. 右鍵點擊 `Fix-Open.command`，選擇「打開」並確認。
4. 運行 `AltTheory.app`，隨後前往「系統設定 → 私隱與保安」，點擊「仍要打開」完成驗證並確認打開。需要時可移至「應用程式」。

亦可在終端機運行 `xattr -dr com.apple.quarantine "$HOME/Downloads/AltTheory/AltTheory.app"`（僅限本倉庫發佈頁下載的壓縮包，SHA-256 校驗值見 `BUILD-INFO-mac.txt`）。

## 首次啟動與設定模型

打開應用後會直接進入對話介面。發送第一條訊息前，前往「設定 → 模型」，透過**官方帳號登入（OAuth）**（支援 OpenRouter、Grok、ChatGPT (Codex)、GitHub Copilot、Kimi For Coding）或 **API 金鑰**（內置快捷設定或自訂介面）接通至少一家服務商即可。

後續升級版本時，先退出目前應用，將新版本解壓到新資料夾再啟動即可。對話記錄、設定、常用提示詞與收藏夾都保存在應用資料夾之外的獨立本地目錄中，升級不會覆蓋原有數據。

## 文件與幫助

完整的中英文用戶文件隨桌面應用一起打包，亦可直接在本倉庫閱讀（中文文件為簡體中文）：

- **入門**：[Alt Theory 簡介](docs/zh-Hans/getting-started/overview.md) · [下載、安裝與設定模型](docs/zh-Hans/getting-started/install-and-setup.md) · [快速開始與介面概覽](docs/zh-Hans/getting-started/quickstart.md)
- **使用指南**：[多線協作](docs/zh-Hans/guides/multi-thread-collaboration.md) · [項目、檔案與右欄工作區](docs/zh-Hans/guides/projects-files-and-right-pane.md) · [提示詞、技能與知識庫](docs/zh-Hans/guides/prompts-skills-and-kb.md) · [累積、找回與延續](docs/zh-Hans/guides/continuity-and-reuse.md) · [理解債](docs/zh-Hans/guides/understanding-debt.md)
- **功能與參考**：[簡體中文完整文件](docs/zh-Hans/README.md) · [Full English documentation](docs/en/README.md) · [重要更新歷史](docs/zh-Hans/major-updates.md) · [故障排查](docs/zh-Hans/references/troubleshooting.md)

在應用內，可以從左欄問號選單打開「幫助中心」瀏覽功能、使用提示與內置技能，亦可點擊「詢問 Alt」，開啟一條預填好 `alt-theory-help` 技能的對話直接提問。

## 本地數據與私隱

所有對話、收藏、提示詞和設定均保存在本機獨立數據目錄中。你所設定的模型服務商只會收到生成回覆所需的對話內容，聯網搜尋也僅連接你啟用的搜尋服務。所有檔案讀寫與指令執行均保持可見，並受所選權限檔位約束。

## 從源代碼建置

面向希望自行檢查代碼或本地打包的開發者（Windows 環境基於 Node.js 24 與 npm 11 測試，根目錄依賴透過 `npx` 調用 pnpm 安裝）：

```bash
git clone https://github.com/syuan-research/alt-theory.git
cd alt-theory
npx pnpm@10.34.5 install --frozen-lockfile
npm --prefix alt-theory-app/frontend ci
npm run build:electron
```

Windows 下建置出的未打包目錄位於 `dist/win-unpacked/`。完整打包檢查與 macOS 建置指令見 [development/releases/release-standard.md](development/releases/release-standard.md)。

```bash
npm run dev:web:local
npm run test:backend
npm run test:frontend
```

## 倉庫結構

- `alt-theory-app/`：會話引擎、本地 Web 服務與桌面端前端介面。
- `agent-assets/`：運行時原則（Soul）、角色、內置技能與知識庫資產。
- `electron/` 與 `scripts/`：Electron 桌面外殼與打包腳本。
- `docs/en/` 與 `docs/zh-Hans/`：中英文用戶文件與配圖。
- `development/architecture/`：技術架構與關鍵設計記錄。
- `development/releases/`：發佈標準與打包說明。

## 授權條款

Alt Theory 軟件代碼採用 MIT License，原創文件與代理資產採用 CC BY 4.0 協議。具體路徑範圍與第三方聲明見 [LICENSE.md](LICENSE.md)。
