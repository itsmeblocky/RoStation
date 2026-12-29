# RoStation

RoStation is a Windows desktop game launcher for Roblox. It provides a console-style game library for Roblox games, launches Roblox off-screen, and streams the game view back into the app.

## Features

- **Roblox Game Library**: Fetches your Roblox games via API, displayed as square tiles
- **Off-Screen Launch**: Launches Roblox hidden off-screen, streams back via WebSocket
- **Input Forwarding**: Keyboard, mouse, and gamepad input forwarded to Roblox
- **Controller Support**: Generic button prompts (A/B/X/Y or shapes), no PlayStation symbols
- **Customizable Theming**: Color palette, background, font, layout direction
- **Roblox Auto-Login**: Automatic account detection via registry, Credential Manager, and DPAPI
- **PS Store-Style Browsing**: Browse Roblox games by genre and category

## Constraints

- No Sony/PlayStation branding, logos, or button symbols (△ ○ ✕ □)
- No Microsoft/Xbox logos
- No ripped game art (only API-fetched thumbnails or user-provided images)
- No DLL injection, hooking, or memory modification
- No frame recording or storage
- No account login UI (auto-detected)
- Windows 10 1903+ / x86_64 only
- No cloud sync

## Requirements

- Windows 10 1903+ (x86_64)
- Rust (stable, MSVC)
- Node.js 18+
- Roblox installed in `%LOCALAPPDATA%\Roblox`

## Build

```bash
npm install
npm run rust  # For Tauri/Rust version
# Or: npm start  # For Electron version
```

## License

MIT
