"""Lets the extension start the Anagram server (Chrome "native messaging").

Chrome runs this for one message at a time. It can only start server.py; it takes no commands or paths.
Run install-helper.cmd once to register it, or install-helper.cmd --uninstall to remove it.
"""

import hashlib
import json
import socket
import struct
import subprocess
import sys
from pathlib import Path

NAME = "com.anagram.server"
HERE = Path(__file__).resolve().parent
REGISTRY = rf"Software\Google\Chrome\NativeMessagingHosts\{NAME}"
PORT = 8765


def extension_id(folder):
    """Chrome derives an unpacked extension's id from its folder path."""
    digest = hashlib.sha256(str(folder).encode("utf-16-le")).hexdigest()[:32]
    return "".join(chr(ord("a") + int(c, 16)) for c in digest)


def install():
    import winreg

    manifest = HERE / "native-host.json"
    ident = extension_id(HERE / "extension")
    manifest.write_text(
        json.dumps(
            {
                "name": NAME,
                "description": "Starts the local Anagram server",
                "path": str(HERE / "launcher.cmd"),
                "type": "stdio",
                "allowed_origins": [f"chrome-extension://{ident}/"],
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, REGISTRY) as key:
        winreg.SetValueEx(key, "", 0, winreg.REG_SZ, str(manifest))
    print(f"Registered for extension {ident}.")


def uninstall():
    import winreg

    try:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, REGISTRY)
        print("Removed.")
    except FileNotFoundError:
        print("It was not registered.")


def server_is_up():
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=1):
            return True
    except OSError:
        return False


def start_server():
    args = [str(HERE / "anagram" / ".venv" / "Scripts" / "python.exe"), "-u", str(HERE / "server.py")]
    with open(HERE / "server.log", "w", encoding="utf-8") as log:  # there is no window to show errors
        # Break away from Chrome so the server outlives this helper.
        for extra in (subprocess.CREATE_BREAKAWAY_FROM_JOB, 0):
            try:
                subprocess.Popen(
                    args,
                    cwd=HERE,
                    stdin=subprocess.DEVNULL,
                    stdout=log,
                    stderr=log,
                    creationflags=subprocess.CREATE_NO_WINDOW | extra,
                )
                return
            except PermissionError:
                if not extra:
                    raise


def answer_chrome():
    size = sys.stdin.buffer.read(4)
    if len(size) < 4:
        return
    sys.stdin.buffer.read(min(struct.unpack("=I", size)[0], 4096))  # content is ignored
    try:
        if server_is_up():
            result = {"state": "running"}
        else:
            start_server()
            result = {"state": "started"}
    except Exception as e:
        result = {"state": "failed", "error": str(e)}
    data = json.dumps(result).encode()
    sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    if "--install" in sys.argv:
        uninstall() if "--uninstall" in sys.argv else install()
    else:
        answer_chrome()
