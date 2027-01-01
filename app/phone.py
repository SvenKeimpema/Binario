"""Optional access from a phone on the same network: HTTPS (needed for the microphone) plus a key."""
import secrets
import shutil
import socket
import subprocess
from pathlib import Path

PORT = 8443
COOKIE = "binario_key"


def lan_ip() -> str:
    """The address on the network that has the default route. No packet is sent."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("192.0.2.1", 9))
        return s.getsockname()[0]


class Phone:
    def __init__(self, folder: Path) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        self.folder = folder
        self.ip: str | None = None
        self.sock: socket.socket | None = None
        key_file = folder / "phone.key"
        if not key_file.exists():
            key_file.write_text(secrets.token_urlsafe(24))
        self.key = key_file.read_text().strip()

    @property
    def url(self) -> str | None:
        return f"https://{self.ip}:{PORT}/?key={self.key}" if self.ip else None

    def allows(self, key: str | None) -> bool:
        return bool(key) and secrets.compare_digest(key.encode(), self.key.encode())

    def certificate(self, ip: str) -> tuple[str, str]:
        cert, private = self.folder / f"{ip}.pem", self.folder / f"{ip}-key.pem"
        if not cert.exists() or not private.exists():
            if not shutil.which("mkcert"):
                raise RuntimeError("mkcert is missing. Install it with: winget install FiloSottile.mkcert")
            subprocess.run(
                ["mkcert", "-cert-file", str(cert), "-key-file", str(private), ip],
                check=True, capture_output=True, timeout=60,
            )
        return str(cert), str(private)

    def open(self) -> tuple[str, str]:
        ip = lan_ip()
        files = self.certificate(ip)
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind((ip, PORT))
        self.sock, self.ip = sock, ip
        return files
