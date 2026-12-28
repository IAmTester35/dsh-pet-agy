# DSH Pet for Antigravity (`dsh-pet-agy`)

Plugin thú cưng Việt hoá (**Bé hầu cá voi**) chạy **bên trong và bám chặt cửa sổ Google Antigravity Desktop** (hỗ trợ **Windows** & **macOS**).

Dự án này tích hợp bộ hoạt ảnh trong suốt VP9-alpha từ [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) vào **Antigravity Desktop** thông qua **Sidecar UI Plugin + Lifecycle Hooks + Electron Window-Anchored Overlay**.

## Tính năng nổi bật

- **Nổi trong suốt bám chặt cửa sổ `Antigravity.exe`:** không chiếm diện tích khung chat như Side Pane, không cướp con trỏ gõ chữ (`showInactive`), click-through ở vùng rìa trong suốt.
- **Chỉ hiện trên Antigravity:** chuyển sang Chrome / VS Code / Excel hoặc thu nhỏ Antigravity là bé tự ẩn ngay; đóng Antigravity là tắt sạch tiến trình.
- **Tự phản ứng thông minh theo từng việc của Agent (`hooks.json`):**
  - `SessionStart`: vẫy tay chào tiếng Việt
  - `PreInvocation`: hoạt ảnh đang suy nghĩ (`Work - thinking`)
  - `PreToolUse`: tự chọn hoạt ảnh theo ngữ cảnh — sửa/viết file → **viết code** (`Writing code`), đọc file/tìm web → **ghi chép** (`Notes taking`), chạy test/build → hồi hộp theo dõi (`Work - busy tapping`), Git/GitHub → **sắp xếp** (`Work - filing`), hỏi xác nhận → **đi qua đi lại chờ** (`Work - pacing`)
  - `PostToolUse`: test/build pass → **ăn mừng ngắn**; test/build gãy → **đập bàn** (`Rage at game`); tool khác lỗi → **thở dài** (`Work - sighing`)
  - `Stop`: hoàn thành lượt dài (`≥ 20s`) tự phát **chime nhẹ** (tắt/bật được trong menu chuột phải) + ăn mừng
  - **Tự ngủ khi rảnh (Auto-sleep):** không có hoạt động 10 phút bé tự ngáp rồi ngủ, tự tỉnh dậy ngay khi có lượt chat mới hoặc khi chạm vào bé
- **Đã Việt hoá sạch sẽ:**
  - Sửa trực tiếp 2 clip có chữ Trung trong bong bóng thoại (`Yeah what to eat.webm`, `Deep-think whisper.webm`) sang tiếng Việt và bật `noMirror: true` để chữ không bị lật ngược.
  - Ẩn sẵn 15 clip lễ hội/chữ viết đặc thù Trung Quốc trong [config/pet-config.json](config/pet-config.json).
- **Tương tác đầy đủ:** chạm để chọc, kéo & ném va chạm trong phạm vi cửa sổ Antigravity, chuột phải mở menu tiếng Việt gốc (không cần Python — tự dùng fallback PowerShell Win32 nếu máy không cài Python).
- **MCP Tools tích hợp sẵn (`mcp_config.json` — không cần `npm install`):** Agent có thể chủ động gọi trực tiếp 4 tool để điều khiển bé:
  - `pet_say`: hiển thị câu thoại tuỳ chỉnh + hoạt ảnh cảm xúc + chime nhẹ
  - `pet_anim`: chạy bất kỳ clip hoạt ảnh nào theo khoá ngữ nghĩa hoặc tên file
  - `pet_mood`: cho bé ngủ / đánh thức / đổi hoạt ảnh ngẫu nhiên / đổi tính cách (`cute` / `roast` / `silent`)
  - `pet_status`: đọc trạng thái hiện tại, cài đặt đã lưu và danh sách clip sẵn có
- **Kèm bảng điều khiển Side Pane:** vẫn mở được trong Side Pane của Antigravity khi muốn thử toàn bộ 100 clip hoạt ảnh hoặc bật/tắt overlay.

---

## Cài đặt nhanh (1 lệnh)

### Windows (PowerShell)

Mở **PowerShell** và chạy đúng 1 dòng:

```powershell
irm https://raw.githubusercontent.com/khoadz2609/dsh-pet-agy/main/install.ps1 | iex
```

### macOS (Apple Silicon `arm64` & Intel `x64`)

Mở **Terminal** và chạy đúng 1 dòng:

```bash
curl -fsSL https://raw.githubusercontent.com/khoadz2609/dsh-pet-agy/main/install.sh | bash
```

*(Trên macOS: `install.sh` tự biên dịch helper native Swift `mac-tracker-native` dùng `NSWorkspace` + `CGWindowListCopyWindowInfo` cho ~0% CPU và **không cần quyền Accessibility**; nếu máy không có `swiftc` sẽ tự fallback sang `osascript`. Electron dùng Chromium nên phát `.webm` trong suốt mượt 100%, không cần chuyển `.mov`.)*

Script cài đặt tự động làm 3 việc:
1. Tải plugin vào `~/.gemini/config/plugins/dsh-pet-agy`.
2. Tải bộ clip nền `.webm` + âm thanh từ gói `dsh-pet` trên npm vào `vendor/dsh-pet/` (hoặc tái sử dụng nếu máy đã cài `dsh-pet`).
3. Tải sẵn Electron runtime (`electron.exe` trên Windows / `Electron.app` trên macOS) vào `electron/` (hoặc tái sử dụng nếu máy đã có trong `~/.dsh/electron/`).

Sau khi cài xong:
- **Mở (hoặc khởi động lại) Antigravity Desktop** — bé sẽ tự hiện trong suốt ở góc dưới-phải cửa sổ Antigravity.
- **Chuột phải lên bé** để đổi hoạt ảnh, thử các trạng thái Agent, đổi **Tính cách thoại** (`Dễ thương` / `Cà khịa dev` / `Im lặng`), bật/tắt theo dõi Agent, tự ngủ khi rảnh, báo âm xong task dài, chỉnh cỡ (`150px – 380px` hoặc giữ `Ctrl + cuộn chuột` trực tiếp trên bé, tự lưu vị trí & kích thước) hoặc đưa về góc dưới-phải.

### Gỡ cài đặt

1. Tắt plugin trong **Plugins > Installed > DSH Pet for Antigravity** (hoặc đóng Antigravity Desktop).
2. Xoá thư mục `~/.gemini/config/plugins/dsh-pet-agy`.

---

## Tuỳ biến thêm clip hoặc thay nhân vật riêng

Plugin ưu tiên nạp file `.webm` (VP9 + alpha `yuva420p`) theo thứ tự:
1. `<plugin>/assets/webm/` *(ưu tiên cao nhất — mặc định chứa 2 clip hội thoại đã Việt hoá)*
2. `%USERPROFILE%\.dsh\dsh-pet\main-animation\webm\`
3. `<plugin>/vendor/dsh-pet/assets/webm/`
4. `%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-pet\assets\webm\`

Chỉ cần thả file `.webm` trùng tên hoạt ảnh vào `assets/webm/` để ghi đè bất kỳ hành động nào.

---

## Kiến trúc thư mục

```text
dsh-pet-agy/
├── plugin.json                        # Manifest plugin Antigravity
├── mcp_config.json                    # Khai báo MCP server stdio (không cần cài dependency)
├── mcp/server.mjs                     # 4 MCP tools: pet_say, pet_anim, pet_mood, pet_status
├── hooks.json                         # Đăng ký lifecycle hooks của Antigravity
├── hooks/notify.mjs                   # Ghi trạng thái agent atomic (<15ms, fail-open)
├── config/pet-config.json             # Cấu hình 100 clip + hội thoại tiếng Việt mặc định
├── assets/
│   ├── logo.svg
│   └── webm/                          # 2 clip hội thoại đã Việt hoá (VP9-alpha)
├── sidecars/pet_pane/
│   ├── sidecar.json                   # Khai báo Sidecar UI (SIDECAR_UI_ENTRYPOINT_AUX_PANE)
│   ├── main.mjs                       # HTTP server (sidecar_sdk) + quản lý vòng đời Electron
│   ├── index.html / styles.css / app.js   # Bảng điều khiển Side Pane
│   └── overlay/
│       ├── electron-main.cjs          # Cửa sổ Electron trong suốt bám Antigravity.exe
│       ├── preload-overlay.cjs        # IPC bridge an toàn cho overlay
│       ├── overlay.html / .css / .js  # Renderer trong suốt + click-through
│       ├── win-tracker.py             # Theo dõi cửa sổ Antigravity.exe trên Windows (Win32 ctypes)
│       ├── win-tracker.ps1            # Fallback PowerShell Win32 trên Windows (không cần Python)
│       ├── mac-tracker.swift          # Native Swift tracker trên macOS (~0% CPU, không cần Accessibility)
│       └── mac-tracker.mjs            # Launcher native Swift + fallback osascript JXA trên macOS
├── install.ps1                        # Bộ cài 1 lệnh cho Windows
├── install.sh                         # Bộ cài 1 lệnh cho macOS (arm64 / x64)
└── LICENSE
```

---

## Nguồn gốc & Bản quyền

- **Mã nguồn tích hợp Antigravity (`dsh-pet-agy`):** Giấy phép **MIT** (xem [LICENSE](LICENSE)).
- **Dự án gốc & tài nguyên hoạt ảnh:** Dựa trên [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) (mã nguồn MIT).
- **Bản quyền hình tượng nhân vật:** Hình tượng cá voi nữ hầu ("Đại Phì Ngư" / nguyên mẫu "Minh Nguyệt" của `@上善无形`, thiết kế dẫn xuất của `@ZipZipPipe` trên Bilibili) áp dụng giấy phép **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)** — **chỉ sử dụng phi thương mại và giữ nguyên ghi nhận tác giả**.
