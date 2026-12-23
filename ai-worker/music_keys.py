"""Global shortcuts registered only for the lifetime of the Spotify service."""

import ctypes
import os
import re
import threading
from ctypes import wintypes

ACTIONS = ("link", "title", "canvas", "variant", "preset", "replay", "show", "toggle")
MODS = {"Ctrl": 2, "Alt": 1, "Shift": 4}


def parse(chord):
    if not isinstance(chord, str):
        raise ValueError("Combinaison indisponible")
    *mods, key = chord.split("+")
    if (
        not mods
        or mods != [m for m in MODS if m in mods]
        or not re.fullmatch(r"[A-Z0-9]|F(?:[1-9]|1[01])", key)
        or chord in ("Alt+F4", "Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+A", "Ctrl+Z", "Ctrl+Y")
    ):
        raise ValueError("Combinaison indisponible")
    return sum(MODS[m] for m in mods) | 0x4000, ord(key) if len(key) == 1 else 111 + int(key[1:])


def validate(keys):
    if not isinstance(keys, dict) or not keys.keys() <= set(ACTIONS):
        raise ValueError("Raccourci invalide")
    if len({parse(chord) for chord in keys.values()}) != len(keys):
        raise ValueError("Raccourci déjà utilisé")
    return keys


def clipboard(text):
    if not text or os.name != "nt":
        return
    # A non-null owner is required after EmptyClipboard. Keep this on the hotkey thread.
    user, kernel = ctypes.windll.user32, ctypes.windll.kernel32
    user.CreateWindowExW.restype = kernel.GlobalAlloc.restype = kernel.GlobalLock.restype = ctypes.c_void_p
    user.SetClipboardData.restype = ctypes.c_void_p
    owner = ctypes.c_void_p(user.CreateWindowExW(0, "STATIC", "", 0, 0, 0, 0, 0, -3, 0, 0, None))
    if not owner.value:
        return
    try:
        data = (text + "\0").encode("utf-16le")
        memory = ctypes.c_void_p(kernel.GlobalAlloc(2, len(data)))
        if not memory.value:
            return
        try:
            address = kernel.GlobalLock(memory)
            if not address:
                return
            ctypes.memmove(address, data, len(data))
            kernel.GlobalUnlock(memory)
            if user.OpenClipboard(owner):
                try:
                    if user.EmptyClipboard() and user.SetClipboardData(13, memory):
                        memory = None
                finally:
                    user.CloseClipboard()
        finally:
            if memory:
                kernel.GlobalFree(memory)
    finally:
        user.DestroyWindow(owner)


class Registry:
    def __init__(self, music):
        self.music = music
        self.changed = threading.Event()
        self.changed.set()

    def run(self, stopping):
        if os.name != "nt":
            return
        user = ctypes.windll.user32
        message = wintypes.MSG()
        active = {}
        try:
            while not stopping.is_set():
                if self.changed.is_set():
                    self.changed.clear()
                    for i in active:
                        user.UnregisterHotKey(None, i)
                    active.clear()
                    with self.music.cv:
                        failed = []
                        for i, (action, combo) in enumerate(self.music.keys.items(), 1):
                            if combo.lower().replace("+", "-") in self.music.reserved:
                                failed.append(action)
                            elif user.RegisterHotKey(None, i, *parse(combo)):
                                active[i] = action
                            else:
                                failed.append(action)
                        self.music.conflicts = failed
                        self.music.touch()
                if not active:
                    self.changed.wait(1)
                    continue
                # Wait for WM_HOTKEY or a settings change without polling the keyboard.
                user.MsgWaitForMultipleObjects(0, None, False, 250, 0x80)
                while user.PeekMessageW(ctypes.byref(message), None, 0x312, 0x312, 1):
                    action = active.get(message.wParam)
                    if action:
                        try:
                            clipboard(self.music.shortcut(action))
                        except (OSError, ValueError):
                            pass
        finally:
            for i in active:
                user.UnregisterHotKey(None, i)
