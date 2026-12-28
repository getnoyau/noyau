"""The least a desktop does with its windows, for a test on a bare X server (DISPLAY): lists them, says which one is active, brings one
to the front and closes one when asked (EWMH). Prints "ready", then runs until its display ends."""
import ctypes
import struct

X = ctypes.CDLL("libX11.so.6")
X.XOpenDisplay.restype = ctypes.c_void_p
X.XInternAtom.restype = X.XDefaultRootWindow.restype = X.XCreateSimpleWindow.restype = ctypes.c_ulong
W = ctypes.c_ulong
D = ctypes.c_void_p(X.XOpenDisplay(None))
ROOT = X.XDefaultRootWindow(D)
MAP_REQUEST, CONFIGURE_REQUEST, UNMAP, DESTROY, CLIENT_MESSAGE = 20, 23, 18, 17, 33
XA_ATOM, XA_WINDOW = 4, 33


class Changes(ctypes.Structure):
    _fields_ = [(name, ctypes.c_int) for name in ("x", "y", "width", "height", "border")] + [("sibling", W), ("mode", ctypes.c_int)]


def atom(name):
    return X.XInternAtom(D, name.encode(), 0)


def put(window, name, kind, values):
    data = (W * max(len(values), 1))(*values)
    X.XChangeProperty(D, W(window), W(atom(name)), W(kind), 32, 0, data, len(values))


# A window can go away between its message and our answer: never a reason to stop.
ignore = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)(lambda *_: 0)
X.XSetErrorHandler(ignore)
X.XSelectInput(D, W(ROOT), ctypes.c_long((1 << 20) | (1 << 19)))
check = X.XCreateSimpleWindow(D, W(ROOT), -10, -10, 1, 1, 0, W(0), W(0))
for window in (ROOT, check):
    put(window, "_NET_SUPPORTING_WM_CHECK", XA_WINDOW, [check])
X.XChangeProperty(D, W(check), W(atom("_NET_WM_NAME")), W(atom("UTF8_STRING")), 8, 0, b"tiny", 4)
put(ROOT, "_NET_SUPPORTED", XA_ATOM, [atom(name) for name in ("_NET_ACTIVE_WINDOW", "_NET_CLIENT_LIST", "_NET_CLIENT_LIST_STACKING", "_NET_CLOSE_WINDOW", "_NET_SUPPORTING_WM_CHECK")])
# From the bottom to the top.
stack = []


def tell():
    put(ROOT, "_NET_CLIENT_LIST", XA_WINDOW, stack)
    put(ROOT, "_NET_CLIENT_LIST_STACKING", XA_WINDOW, stack)
    put(ROOT, "_NET_ACTIVE_WINDOW", XA_WINDOW, stack[-1:] or [0])


def activate(window):
    if window in stack:
        stack.remove(window)
    stack.append(window)
    X.XRaiseWindow(D, W(window))
    X.XSetInputFocus(D, W(window), 1, W(0))
    tell()


def ask_to_close(window):
    event = ctypes.create_string_buffer(192)
    struct.pack_into("i", event, 0, CLIENT_MESSAGE)
    struct.pack_into("LLi", event, 32, window, atom("WM_PROTOCOLS"), 32)
    struct.pack_into("l", event, 56, atom("WM_DELETE_WINDOW"))
    X.XSendEvent(D, W(window), 0, ctypes.c_long(0), event)


tell()
X.XSync(D, 0)
print("ready", flush=True)
event = ctypes.create_string_buffer(192)
while True:
    X.XNextEvent(D, event)
    kind = struct.unpack_from("i", event, 0)[0]
    window = struct.unpack_from("L", event, 32 if kind == CLIENT_MESSAGE else 40)[0]
    if kind == MAP_REQUEST:
        X.XMapWindow(D, W(window))
        activate(window)
    elif kind == CONFIGURE_REQUEST:
        x, y, width, height, border = struct.unpack_from("5i", event, 48)
        mask = struct.unpack_from("L", event, 88)[0] & 0x1F
        X.XConfigureWindow(D, W(window), ctypes.c_uint(mask), ctypes.byref(Changes(x, y, width, height, border, 0, 0)))
    elif kind in (UNMAP, DESTROY) and window in stack:
        stack.remove(window)
        if stack:
            activate(stack[-1])
        else:
            tell()
    elif kind == CLIENT_MESSAGE:
        message = struct.unpack_from("L", event, 40)[0]
        if message == atom("_NET_ACTIVE_WINDOW"):
            activate(window)
        elif message == atom("_NET_CLOSE_WINDOW"):
            ask_to_close(window)
    X.XFlush(D)
