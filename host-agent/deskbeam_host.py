"""
DeskBeam Cross-Platform Host Agent (Windows, macOS, Linux).

Captures the desktop display, streams adaptive JPEG frames over the DeskBeam
binary relay protocol, and injects mouse, scroll, keyboard, and clipboard events
sent from the iPadOS or Web client.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import io
import json
import os
import platform
import secrets
import socket
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import mss
from PIL import Image, ImageGrab
from pynput import keyboard, mouse
import pyperclip
import websockets


QUALITY_PROFILES = {
    "speed": {"scale": 0.55, "jpeg_quality": 45, "fps": 20},
    "balanced": {"scale": 0.75, "jpeg_quality": 65, "fps": 20},
    "hd": {"scale": 1.0, "jpeg_quality": 82, "fps": 15},
}

SPECIAL_KEY_MAP = {
    "Escape": keyboard.Key.esc,
    "Tab": keyboard.Key.tab,
    "Enter": keyboard.Key.enter,
    "Return": keyboard.Key.enter,
    "Backspace": keyboard.Key.backspace,
    "Delete": keyboard.Key.delete,
    "ArrowUp": keyboard.Key.up,
    "ArrowDown": keyboard.Key.down,
    "ArrowLeft": keyboard.Key.left,
    "ArrowRight": keyboard.Key.right,
    "Home": keyboard.Key.home,
    "End": keyboard.Key.end,
    "PageUp": keyboard.Key.page_up,
    "PageDown": keyboard.Key.page_down,
    "Space": keyboard.Key.space,
    " ": keyboard.Key.space,
    "CapsLock": keyboard.Key.caps_lock,
    "Shift": keyboard.Key.shift,
    "Control": keyboard.Key.ctrl,
    "Alt": keyboard.Key.alt,
    "Meta": keyboard.Key.cmd,
}
for _fn in range(1, 13):
    SPECIAL_KEY_MAP[f"F{_fn}"] = getattr(keyboard.Key, f"f{_fn}")


@dataclass
class MonitorGeometry:
    left: int
    top: int
    width: int
    height: int


def load_or_create_config(config_path: Optional[Path] = None) -> dict[str, Any]:
    path = config_path or (Path.home() / ".deskbeam" / "config.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("deviceSecret"):
                return data
        except Exception:
            pass

    cfg = {
        "deskId": "",
        "deviceSecret": secrets.token_hex(24),
        "deviceName": socket.gethostname(),
    }
    path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    return cfg


def save_config(cfg: dict[str, Any], config_path: Optional[Path] = None) -> None:
    path = config_path or (Path.home() / ".deskbeam" / "config.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")


def build_binary_frame_packet(session_id: str, jpeg_bytes: bytes) -> bytes:
    session_ascii = session_id.encode("ascii")
    if len(session_ascii) != 36:
        raise ValueError(f"Expected 36-char UUID session_id, got {len(session_ascii)}")
    return b"\x01" + session_ascii + jpeg_bytes


def map_normalized_point(x_norm: float, y_norm: float, mon: MonitorGeometry) -> tuple[int, int]:
    cx = min(1.0, max(0.0, float(x_norm)))
    cy = min(1.0, max(0.0, float(y_norm)))
    px = int(round(mon.left + cx * max(1, mon.width - 1)))
    py = int(round(mon.top + cy * max(1, mon.height - 1)))
    return px, py


def resolve_key(key_name: str) -> Any:
    if key_name in SPECIAL_KEY_MAP:
        return SPECIAL_KEY_MAP[key_name]
    lower = key_name.lower()
    aliases = {
        "ctrl": keyboard.Key.ctrl,
        "control": keyboard.Key.ctrl,
        "alt": keyboard.Key.alt,
        "option": keyboard.Key.alt,
        "cmd": keyboard.Key.cmd,
        "meta": keyboard.Key.cmd,
        "win": keyboard.Key.cmd,
        "super": keyboard.Key.cmd,
        "shift": keyboard.Key.shift,
        "delete": keyboard.Key.delete,
        "del": keyboard.Key.delete,
        "esc": keyboard.Key.esc,
    }
    if lower in aliases:
        return aliases[lower]
    if len(key_name) == 1:
        return key_name
    return None


class InputInjector:
    def __init__(self) -> None:
        self._mouse = mouse.Controller()
        self._keyboard = keyboard.Controller()

    def apply_event(self, event: dict[str, Any], mon: MonitorGeometry) -> None:
        kind = event.get("kind")
        if kind == "mouse_move":
            px, py = map_normalized_point(event.get("x", 0.5), event.get("y", 0.5), mon)
            self._mouse.position = (px, py)
        elif kind == "mouse_click":
            px, py = map_normalized_point(event.get("x", 0.5), event.get("y", 0.5), mon)
            self._mouse.position = (px, py)
            btn = self._button(event.get("button", "left"))
            count = int(event.get("clicks", 1))
            self._mouse.click(btn, count)
        elif kind == "mouse_down":
            px, py = map_normalized_point(event.get("x", 0.5), event.get("y", 0.5), mon)
            self._mouse.position = (px, py)
            self._mouse.press(self._button(event.get("button", "left")))
        elif kind == "mouse_up":
            px, py = map_normalized_point(event.get("x", 0.5), event.get("y", 0.5), mon)
            self._mouse.position = (px, py)
            self._mouse.release(self._button(event.get("button", "left")))
        elif kind == "mouse_scroll":
            dx = int(event.get("dx", 0))
            dy = int(event.get("dy", 0))
            self._mouse.scroll(dx, dy)
        elif kind == "text":
            text = str(event.get("text", ""))
            if text:
                self._keyboard.type(text)
        elif kind == "key_press":
            self._press_key_with_mods(str(event.get("key", "")), event.get("mods") or {})
        elif kind == "key_combo":
            keys = [resolve_key(str(k)) for k in event.get("keys", [])]
            keys = [k for k in keys if k is not None]
            for k in keys:
                self._keyboard.press(k)
            for k in reversed(keys):
                self._keyboard.release(k)

    def _button(self, name: str) -> mouse.Button:
        if name == "right":
            return mouse.Button.right
        if name == "middle":
            return mouse.Button.middle
        return mouse.Button.left

    def _press_key_with_mods(self, key_name: str, mods: dict[str, bool]) -> None:
        key_obj = resolve_key(key_name)
        if key_obj is None:
            return
        active_mods = []
        if mods.get("ctrl"):
            active_mods.append(keyboard.Key.ctrl)
        if mods.get("alt"):
            active_mods.append(keyboard.Key.alt)
        if mods.get("meta"):
            active_mods.append(keyboard.Key.cmd)
        if mods.get("shift") and not (isinstance(key_obj, str) and key_obj.isupper()):
            active_mods.append(keyboard.Key.shift)

        for m in active_mods:
            self._keyboard.press(m)
        try:
            self._keyboard.press(key_obj)
            self._keyboard.release(key_obj)
        finally:
            for m in reversed(active_mods):
                self._keyboard.release(m)


def prompt_consent_sync(caller_name: str, caller_id: str, platform_name: str) -> bool:
    """
    Shows a desktop GUI prompt (Tkinter) when available, falling back to terminal stdin.
    """
    try:
        import tkinter as tk
        from tkinter import messagebox

        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        accepted = messagebox.askyesno(
            "DeskBeam — Incoming Connection",
            f"{caller_name} ({caller_id}, {platform_name}) wants to view and control your screen.\n\nAccept connection?",
        )
        root.destroy()
        return bool(accepted)
    except Exception:
        ans = input(f"[DeskBeam] Accept session from {caller_name} ({caller_id})? [y/N]: ").strip().lower()
        return ans in {"y", "yes"}


class DeskBeamHostAgent:
    def __init__(
        self,
        server_url: str,
        monitor_index: int = 1,
        unattended_password: Optional[str] = None,
        auto_accept: bool = False,
        device_name: Optional[str] = None,
    ) -> None:
        self.server_url = server_url
        self.monitor_index = monitor_index
        self.unattended_password = unattended_password
        self.auto_accept = auto_accept
        self.cfg = load_or_create_config()
        if device_name:
            self.cfg["deviceName"] = device_name
        self.injector = InputInjector()
        self.active_session_id: Optional[str] = None
        self.quality_profile = "hd"
        self.monitor_geom = MonitorGeometry(0, 0, 1920, 1080)
        self._stop_stream = asyncio.Event()
        self._stream_task: Optional[asyncio.Task] = None

    async def run(self) -> None:
        while True:
            try:
                async with websockets.connect(self.server_url, max_size=16 * 1024 * 1024) as ws:
                    await self._register(ws)
                    async for raw in ws:
                        if isinstance(raw, bytes):
                            continue
                        msg = json.loads(raw)
                        await self._handle_message(ws, msg)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                print(f"[DeskBeam] Connection lost ({exc}). Reconnecting in 3s…", file=sys.stderr)
                await self._stop_active_stream()
                await asyncio.sleep(3)

    async def _register(self, ws: Any) -> None:
        payload = {
            "type": "register",
            "deskId": self.cfg.get("deskId") or "",
            "deviceSecret": self.cfg["deviceSecret"],
            "deviceName": self.cfg["deviceName"],
            "platform": platform.system().lower(),
            "capabilities": {
                "viewScreen": True,
                "remoteControl": True,
                "clipboard": True,
            },
            "trustedUsers": self.cfg.get("trustedUsers") or {},
        }
        if self.unattended_password:
            payload["unattendedPassword"] = self.unattended_password
        await ws.send(json.dumps(payload))

    async def _handle_message(self, ws: Any, msg: dict[str, Any]) -> None:
        mtype = msg.get("type")
        if mtype == "registered":
            self.cfg["deskId"] = msg["deskId"]
            save_config(self.cfg)
            desk_id = msg["deskId"]
            formatted = f"{desk_id[:3]} {desk_id[3:6]} {desk_id[6:]}"
            print(f"\n=== DeskBeam Host Ready ===")
            print(f"Your Desk ID : {formatted}")
            print(f"Device Name  : {self.cfg['deviceName']}")
            print(f"Relay Server : {self.server_url}")
            print("Waiting for incoming connections…\n")

        elif mtype == "incoming-session":
            session_id = msg["sessionId"]
            caller_name = msg.get("callerName", "Unknown")
            caller_id = msg.get("callerId", "---------")
            caller_platform = msg.get("callerPlatform", "unknown")
            username = msg.get("username")
            display_caller = f"{caller_name} [user: {username}]" if username else caller_name
            print(f"[DeskBeam] Incoming connection from {display_caller} ({caller_id}, {caller_platform})…")

            if self.auto_accept:
                accepted = True
            else:
                accepted = await asyncio.to_thread(prompt_consent_sync, display_caller, caller_id, caller_platform)

            await ws.send(json.dumps({
                "type": "session-response",
                "sessionId": session_id,
                "accepted": accepted,
                "permissions": {"remoteControl": True, "clipboard": True},
            }))

        elif mtype == "session-started":
            self.active_session_id = msg["sessionId"]
            trusted_user = msg.get("trustedUser")
            if isinstance(trusted_user, dict) and trusted_user.get("username") and trusted_user.get("passwordHash"):
                trusted = self.cfg.setdefault("trustedUsers", {})
                trusted[trusted_user["username"]] = trusted_user["passwordHash"]
                save_config(self.cfg)
                print(f"[DeskBeam] Saved trusted user '{trusted_user['username']}' for future seamless access.")
            print(f"[DeskBeam] Session started with {msg.get('callerName')} ({msg.get('callerId')})")
            await self._start_stream(ws, self.active_session_id)

        elif mtype == "session-ended":
            print(f"[DeskBeam] Session ended ({msg.get('reason')})")
            await self._stop_active_stream()

        elif mtype == "quality":
            profile = msg.get("profile")
            if profile in QUALITY_PROFILES:
                self.quality_profile = profile
                print(f"[DeskBeam] Quality profile changed to: {profile}")

        elif mtype == "input":
            event = msg.get("event")
            if isinstance(event, dict):
                self.injector.apply_event(event, self.monitor_geom)

        elif mtype == "clipboard":
            text = msg.get("text")
            if isinstance(text, str):
                try:
                    pyperclip.copy(text)
                except Exception:
                    pass

    async def _start_stream(self, ws: Any, session_id: str) -> None:
        await self._stop_active_stream()
        self._stop_stream.clear()
        self._stream_task = asyncio.create_task(self._capture_loop(ws, session_id))

    async def _stop_active_stream(self) -> None:
        self.active_session_id = None
        self._stop_stream.set()
        if self._stream_task:
            self._stream_task.cancel()
            try:
                await self._stream_task
            except asyncio.CancelledError:
                pass
            self._stream_task = None

    async def _capture_loop(self, ws: Any, session_id: str) -> None:
        last_digest: Optional[bytes] = None
        last_sent_at = 0.0

        with mss.mss() as sct:
            mon_idx = max(0, min(self.monitor_index, len(sct.monitors) - 1))
            raw_mon = sct.monitors[mon_idx]
            self.monitor_geom = MonitorGeometry(
                left=int(raw_mon["left"]),
                top=int(raw_mon["top"]),
                width=int(raw_mon["width"]),
                height=int(raw_mon["height"]),
            )

            while not self._stop_stream.is_set():
                t0 = time.monotonic()
                prof = QUALITY_PROFILES[self.quality_profile]
                try:
                    try:
                        shot = sct.grab(raw_mon)
                        img = Image.frombytes("RGB", shot.size, shot.rgb)
                    except Exception:
                        bbox = (
                            self.monitor_geom.left,
                            self.monitor_geom.top,
                            self.monitor_geom.left + self.monitor_geom.width,
                            self.monitor_geom.top + self.monitor_geom.height,
                        )
                        if platform.system() == "Windows":
                            img = ImageGrab.grab(bbox=bbox, all_screens=True).convert("RGB")
                        else:
                            img = ImageGrab.grab(bbox=bbox).convert("RGB")

                    scale = prof["scale"]
                    if scale < 1.0:
                        new_w = max(320, int(img.width * scale))
                        new_h = max(180, int(img.height * scale))
                        img = img.resize((new_w, new_h), Image.Resampling.BILINEAR)

                    # Skip identical idle frames unless 1.5s elapsed (keepalive frame)
                    thumb = img.resize((64, 36), Image.Resampling.NEAREST).tobytes()
                    digest = hashlib.blake2b(thumb, digest_size=16).digest()
                    now = time.monotonic()
                    if digest != last_digest or (now - last_sent_at) >= 1.5:
                        buf = io.BytesIO()
                        img.save(buf, format="JPEG", quality=prof["jpeg_quality"], optimize=False)
                        packet = build_binary_frame_packet(session_id, buf.getvalue())
                        await ws.send(packet)
                        last_digest = digest
                        last_sent_at = now
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    print(f"[DeskBeam] Frame capture/send error: {exc}", file=sys.stderr)
                    await asyncio.sleep(0.5)

                elapsed = time.monotonic() - t0
                delay = max(0.005, (1.0 / prof["fps"]) - elapsed)
                await asyncio.sleep(delay)


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="DeskBeam Cross-Platform Host Agent")
    parser.add_argument("--server", default=os.environ.get("DESKBEAM_SERVER", "ws://localhost:8787"), help="Signaling/relay WebSocket URL")
    parser.add_argument("--monitor", type=int, default=1, help="Monitor index (1 = primary)")
    parser.add_argument("--password", default=os.environ.get("DESKBEAM_PASSWORD"), help="Optional unattended access password")
    parser.add_argument("--auto-accept", action="store_true", help="Automatically accept incoming connections (use with caution)")
    parser.add_argument("--name", default=None, help="Custom device name shown to callers")
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args()
    agent = DeskBeamHostAgent(
        server_url=args.server,
        monitor_index=args.monitor,
        unattended_password=args.password,
        auto_accept=args.auto_accept,
        device_name=args.name,
    )
    try:
        asyncio.run(agent.run())
    except KeyboardInterrupt:
        print("\n[DeskBeam] Host stopped.")


if __name__ == "__main__":
    main()
