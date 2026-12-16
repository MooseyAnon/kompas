"""Owner-only Gmail smoke. Secrets travel through an anonymous inherited pipe."""

import getpass
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path


OWNER_GATE_EXIT_CODE = 2
OWNER_GATE_MESSAGE = "NOT RUN — OWNER GATE"


def main() -> int:
    if not sys.stdin.isatty():
        print(f"{OWNER_GATE_MESSAGE}: an interactive terminal is required.")
        return OWNER_GATE_EXIT_CODE

    root = Path(__file__).resolve().parent.parent

    print("Read src/main/modules/email/gmail-imap/SMOKE.md first.")
    print("This accesses only an owner-approved, prepared Gmail test mailbox.")
    print(
        "It uses isolated temporary encrypted storage "
        "with an ephemeral local key."
    )
    consent = input(
        "Authorize this smoke and temporary local-key mode? Type AUTHORIZE: "
    )

    if consent != "AUTHORIZE":
        print(OWNER_GATE_MESSAGE)
        return OWNER_GATE_EXIT_CODE

    # Hide both inputs. Neither is placed in argv, environment, or a disk file.
    address = getpass.getpass("Test Gmail address (hidden): ")
    password = getpass.getpass("Generated app password (hidden): ")

    if not address or not password:
        print(OWNER_GATE_MESSAGE)
        return OWNER_GATE_EXIT_CODE

    node = shutil.which("node")

    if not node:
        print("Node is required.")
        return OWNER_GATE_EXIT_CODE

    read_fd, write_fd = os.pipe()

    try:
        os.write(
            write_fd,
            json.dumps(
                {"emailAddress": address, "appPassword": password}
            ).encode(),
        )
        os.close(write_fd)
        write_fd = -1
        address = password = ""

        env = {
            **os.environ,
            "GMAIL_IMAP_LIVE": "1",
            "GMAIL_IMAP_SECRET_FD": str(read_fd),
        }

        return subprocess.run(
            [
                node,
                "node_modules/vitest/vitest.mjs",
                "run",
                "--pool=threads",
                "test/gmail-imap-live.test.ts",
            ],
            cwd=root,
            env=env,
            pass_fds=(read_fd,),
            check=False,
        ).returncode
    finally:
        os.close(read_fd)
        if write_fd >= 0:
            os.close(write_fd)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (EOFError, KeyboardInterrupt):
        print(f"\n{OWNER_GATE_MESSAGE}")
        sys.exit(OWNER_GATE_EXIT_CODE)
