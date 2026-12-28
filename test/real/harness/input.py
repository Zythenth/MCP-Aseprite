# Real mouse and keyboard events through the XTEST extension, spoken directly to the
# X server so that no client library has to be installed.
# Usage: python3 -I input.py DISPLAY "move 10 20" "down" "up" "click" "key Return" "combo Control_L z" "sleep 0.2"
import socket
import struct
import sys
import time

KEYSYMS = {
    "space": 0x20, "BackSpace": 0xFF08, "Tab": 0xFF09, "Return": 0xFF0D, "Escape": 0xFF1B, "Left": 0xFF51, "Up": 0xFF52,
    "Right": 0xFF53, "Down": 0xFF54, "Shift_L": 0xFFE1, "Control_L": 0xFFE3, "Alt_L": 0xFFE9, "Delete": 0xFFFF,
}
KEY_PRESS, KEY_RELEASE, BUTTON_PRESS, BUTTON_RELEASE, MOTION = 2, 3, 4, 5, 6

server = socket.socket(socket.AF_UNIX)
server.connect("/tmp/.X11-unix/X" + sys.argv[1].lstrip(":").split(".")[0])


def read(size):
    data = b""
    while len(data) < size:
        chunk = server.recv(size - len(data))
        if not chunk:
            raise SystemExit("The X server closed the connection")
        data += chunk
    return data


def reply():
    while True:
        head = read(32)
        if head[0] == 0:
            raise SystemExit("X error %d" % head[1])
        if head[0] == 1:
            return head, read(4 * struct.unpack("<I", head[4:8])[0])


server.sendall(struct.pack("<BxHHHHxx", ord("l"), 11, 0, 0, 0))
status, _, _, length = struct.unpack("<BxHHH", read(8))
setup = read(4 * length)
if status != 1:
    raise SystemExit("The X server refused the connection")
first_keycode, last_keycode = setup[26], setup[27]

server.sendall(struct.pack("<BxHHxx", 98, 4, 5) + b"XTEST\0\0\0")
present, xtest = reply()[0][8:10]
if not present:
    raise SystemExit("The X server has no XTEST extension")

server.sendall(struct.pack("<BxHBBxx", 101, 2, first_keycode, last_keycode - first_keycode + 1))
head, body = reply()
per_key = head[1]
keycodes = {}
for index, (keysym,) in enumerate(struct.iter_unpack("<I", body)):
    keycodes.setdefault(keysym, first_keycode + index // per_key)


def send(kind, detail=0, x=0, y=0):
    server.sendall(struct.pack("<BBHBBxxII8xhh7xB", xtest, 2, 9, kind, detail, 0, 0, x, y, 0))
    server.sendall(struct.pack("<BxH", 43, 1))  # GetInputFocus: its reply means the event was taken
    reply()
    time.sleep(0.05)


def keycode(name):
    keysym = KEYSYMS.get(name) or (ord(name) if len(name) == 1 else 0xFFBD + int(name[1:]) if name[0] == "F" else None)
    if keysym not in keycodes:
        raise SystemExit("Unknown key '%s'" % name)
    return keycodes[keysym]


for command in sys.argv[2:]:
    parts = command.split()
    if parts[0] == "move":
        send(MOTION, 0, int(parts[1]), int(parts[2]))
    elif parts[0] == "down":
        send(BUTTON_PRESS, 1)
    elif parts[0] == "up":
        send(BUTTON_RELEASE, 1)
    elif parts[0] == "click":
        send(BUTTON_PRESS, 1)
        send(BUTTON_RELEASE, 1)
    elif parts[0] == "key":
        send(KEY_PRESS, keycode(parts[1]))
        send(KEY_RELEASE, keycode(parts[1]))
    elif parts[0] == "combo":
        for name in parts[1:]:
            send(KEY_PRESS, keycode(name))
        for name in reversed(parts[1:]):
            send(KEY_RELEASE, keycode(name))
    elif parts[0] == "sleep":
        time.sleep(float(parts[1]))
    else:
        raise SystemExit("Unknown command '%s'" % command)
