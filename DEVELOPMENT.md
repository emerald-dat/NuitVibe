# Mã nguồn NuitVibe 0.4.0

Dựng lại từ gói phát hành `NuitVibe-x64-v0.4.0.zip`
(SHA-256 `d1391917bab3c166f3e88e3e8363db4eab990dca2cbee8e0942139ba4b1c1ad6`).
Mã ứng dụng giữ nguyên như trong gói, kể cả các lỗi đã biết.

## Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `main.js`, `preload.js`, `lib/`, `renderer/`, `assets/`, `features/` | Mã ứng dụng Electron |
| `native/bin/win32-x64/`, `native/taskbar-engine/` | Tệp nhị phân lấy nguyên từ gói phát hành |
| `Source/` | Mã C# và phần mã TranslucentTB (GPL-3.0) kèm trong gói |
| `third_party/battery-hub-native/` | Mã C# tham khảo từ Battery Hub (MIT); chưa xác minh khớp với tệp .exe đang dùng |
| `test/` | Test tái hiện lỗi |

## Lệnh

    npm ci
    npm run build:dir    # ra dist/win-unpacked
    npm run build        # ra file zip trong dist/
    npm run test:audit   # 5 test hiện đều trượt: đó là 5 lỗi đã biết

`npm start` mở được giao diện nhưng engine taskbar và phần quét pin Bluetooth tìm
tệp trong thư mục đóng gói, nên muốn thử đầy đủ phải dùng bản build.

## Thay đổi so với gói phát hành

- `package.json`: thêm lệnh, `devDependencies` và cấu hình electron-builder (bản gốc không kèm).
- `package-lock.json`: cập nhật theo các phụ thuộc trên.
- `Source/Build.cmd`: đường ra của `screen-watch.exe` đổi sang `native/bin/win32-x64/`.

## Chưa có

- Mã nguồn của `native/bin/win32-x64/NuitVibe.exe` (tiến trình trợ giúp).
- `Build.cmd` không biên dịch `BtScan.cs`, `TaskbarProbe.cs`; tệp `.exe` tương ứng dùng bản có sẵn.
- `Build.cmd` tạo `NuitVibe Taskbar.exe` trong `Source/`; cần chép sang `native/taskbar-engine/`.
- Bộ test và lịch sử Git của các đợt sửa trước không nằm trong gói phát hành.
