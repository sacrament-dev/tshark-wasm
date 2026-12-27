// Takes the network away from the programs. Emscripten would make a WebSocket
// for a socket. Reading captures needs neither, but a Lua script could reach
// one: by turning on the preference for looking up names, and by writing the
// address of a server into /etc/resolv.conf.
addToLibrary({
  __syscall_socket: () => -{{{ cDefs.EAFNOSUPPORT }}},
});
