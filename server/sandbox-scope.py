"""Lance une commande dans un domaine Landlock limité (bac à sable U3).

Sans lui, le réseau partagé laisse joindre les sockets abstraites de la machine (écran X11, ICE) :
un agent pourrait taper au clavier de la session graphique. Portée : sockets abstraites et signaux.
"""
import ctypes
import os
import sys

SYS_CREATE, SYS_RESTRICT, PR_SET_NO_NEW_PRIVS = 444, 446, 38
SCOPE_ABSTRACT_UNIX_SOCKET, SCOPE_SIGNAL = 1, 2


class Ruleset(ctypes.Structure):
    _fields_ = [("handled_access_fs", ctypes.c_uint64), ("handled_access_net", ctypes.c_uint64), ("scoped", ctypes.c_uint64)]


def fail(message):
    sys.stderr.write(f"noyau-sandbox: {message}\n")
    sys.exit(126)


def main(argv):
    if len(argv) < 2:
        fail("commande manquante")
    libc = ctypes.CDLL(None, use_errno=True)
    libc.syscall.restype = ctypes.c_long
    abi = libc.syscall(ctypes.c_long(SYS_CREATE), ctypes.c_void_p(None), ctypes.c_size_t(0), ctypes.c_uint32(1))
    if abi < 6:
        fail(f"Landlock ABI {abi} < 6 : portée des sockets abstraites indisponible")
    ruleset = Ruleset(0, 0, SCOPE_ABSTRACT_UNIX_SOCKET | SCOPE_SIGNAL)
    fd = libc.syscall(ctypes.c_long(SYS_CREATE), ctypes.byref(ruleset), ctypes.c_size_t(ctypes.sizeof(ruleset)), ctypes.c_uint32(0))
    if fd < 0:
        fail(f"landlock_create_ruleset : {os.strerror(ctypes.get_errno())}")
    if libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0:
        fail(f"no_new_privs : {os.strerror(ctypes.get_errno())}")
    if libc.syscall(ctypes.c_long(SYS_RESTRICT), ctypes.c_int(fd), ctypes.c_uint32(0)) != 0:
        fail(f"landlock_restrict_self : {os.strerror(ctypes.get_errno())}")
    os.close(fd)
    try:
        os.execvp(argv[1], argv[1:])
    except OSError as error:
        fail(f"{argv[1]} : {error.strerror}")


if __name__ == "__main__":
    main(sys.argv)
