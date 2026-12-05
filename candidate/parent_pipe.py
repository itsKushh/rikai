"""Read the desktop control pipe without locking the Windows CRT during native-library startup."""

import os
import sys


def command_lines(stopped, interval=0.05):
    # La lecture bloquante du CRT Windows garde le verrou du descripteur stdin.
    # Certaines DLL consultent les descripteurs pendant leur initialisation.
    if sys.platform != "win32":
        yield from sys.stdin
        return

    import ctypes
    import msvcrt
    from ctypes import wintypes

    handle = wintypes.HANDLE(msvcrt.get_osfhandle(sys.stdin.fileno()))
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetFileType.argtypes = [wintypes.HANDLE]
    kernel.GetFileType.restype = wintypes.DWORD
    if kernel.GetFileType(handle) != 3:  # FILE_TYPE_PIPE
        yield from sys.stdin
        return
    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
    peek = kernel.PeekNamedPipe
    peek.argtypes = [
        wintypes.HANDLE,
        wintypes.LPVOID,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
        ctypes.POINTER(wintypes.DWORD),
        ctypes.POINTER(wintypes.DWORD),
    ]
    peek.restype = wintypes.BOOL
    available = wintypes.DWORD()
    pending = bytearray()
    while not stopped.is_set():
        if not peek(handle, None, 0, None, ctypes.byref(available), None):
            error = ctypes.get_last_error()
            if error in (109, 232, 233):  # canal fermé ou déconnecté
                break
            raise ctypes.WinError(error)
        if not available.value:
            stopped.wait(interval)
            continue
        chunk = os.read(sys.stdin.fileno(), min(available.value, 65536))
        if not chunk:
            break
        lines = chunk.split(b"\n")
        pending.extend(lines[0])
        for tail in lines[1:]:
            yield bytes(pending)
            pending = bytearray(tail)
    if pending:
        yield bytes(pending)
