// A stand-in for the two `ps` invocations the daemon makes, for processes running under the
// Seatbelt sandbox: /bin/ps is setuid root, and sandbox-exec refuses to exec setuid binaries.
// Output matches `ps` under LC_ALL=C so process identities compare equal across both readers.
//
//   paseo-ps -A -ww -o pid= -o ppid= -o lstart=
//   paseo-ps -ww -p <pid> -o lstart= -o command=
//
// Exit 1 with no output when -p names no process, like ps.

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/proc.h>
#include <sys/sysctl.h>
#include <time.h>

// kinfo_proc through sysctl is readable for every process without privileges; proc_pidinfo is
// not (it fails for other users' processes, which `ps -A` lists).
static struct kinfo_proc *read_processes(size_t *count) {
  int mib[3] = {CTL_KERN, KERN_PROC, KERN_PROC_ALL};
  size_t size = 0;
  for (int attempt = 0; attempt < 5; attempt++) {
    if (sysctl(mib, 3, NULL, &size, NULL, 0) != 0) return NULL;
    size += size / 8 + sizeof(struct kinfo_proc) * 16;  // processes can appear between calls
    struct kinfo_proc *list = malloc(size);
    if (!list) return NULL;
    if (sysctl(mib, 3, list, &size, NULL, 0) == 0) {
      *count = size / sizeof(struct kinfo_proc);
      return list;
    }
    free(list);
  }
  return NULL;
}

static int read_one(int pid, struct kinfo_proc *out) {
  int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, pid};
  size_t size = sizeof(*out);
  if (sysctl(mib, 4, out, &size, NULL, 0) != 0 || size == 0) return 0;
  return out->kp_proc.p_pid == pid;
}

static void format_lstart(time_t seconds, char *out, size_t out_size) {
  struct tm tm;
  localtime_r(&seconds, &tm);
  strftime(out, out_size, "%a %b %e %H:%M:%S %Y", &tm);
}

// argv joined by spaces, as `ps -o command=` prints it. Empty when it cannot be read.
static void command_line(int pid, char *out, size_t out_size) {
  out[0] = '\0';
  int mib[3] = {CTL_KERN, KERN_PROCARGS2, pid};
  size_t size = 0;
  if (sysctl(mib, 3, NULL, &size, NULL, 0) != 0 || size == 0) return;
  char *buffer = malloc(size);
  if (!buffer) return;
  if (sysctl(mib, 3, buffer, &size, NULL, 0) != 0 || size < sizeof(int)) {
    free(buffer);
    return;
  }
  int argc;
  memcpy(&argc, buffer, sizeof(argc));
  char *cursor = buffer + sizeof(argc);
  char *end = buffer + size;
  while (cursor < end && *cursor != '\0') cursor++;  // executable path
  while (cursor < end && *cursor == '\0') cursor++;  // padding
  size_t used = 0;
  for (int i = 0; i < argc && cursor < end; i++) {
    size_t length = strnlen(cursor, (size_t)(end - cursor));
    if (used + length + 2 >= out_size) break;
    if (i > 0) out[used++] = ' ';
    memcpy(out + used, cursor, length);
    used += length;
    cursor += length + 1;
  }
  out[used] = '\0';
  free(buffer);
}

static int list_all(void) {
  size_t count = 0;
  struct kinfo_proc *list = read_processes(&count);
  if (!list) return 1;
  int printed = 0;
  for (size_t i = 0; i < count; i++) {
    if (list[i].kp_proc.p_pid <= 0) continue;
    char lstart[64];
    format_lstart((time_t)list[i].kp_proc.p_un.__p_starttime.tv_sec, lstart, sizeof(lstart));
    printf("%5d %5d %s\n", list[i].kp_proc.p_pid, (int)list[i].kp_eproc.e_ppid, lstart);
    printed++;
  }
  free(list);
  return printed > 0 ? 0 : 1;
}

static int show_one(int pid) {
  struct kinfo_proc info;
  if (!read_one(pid, &info)) return 1;
  char lstart[64];
  char command[8192];
  format_lstart((time_t)info.kp_proc.p_un.__p_starttime.tv_sec, lstart, sizeof(lstart));
  command_line(pid, command, sizeof(command));
  printf("%-24s %s\n", lstart, command);
  return 0;
}

int main(int argc, char **argv) {
  if (argc == 9 && strcmp(argv[1], "-A") == 0 && strcmp(argv[2], "-ww") == 0 &&
      strcmp(argv[3], "-o") == 0 && strcmp(argv[4], "pid=") == 0 && strcmp(argv[5], "-o") == 0 &&
      strcmp(argv[6], "ppid=") == 0 && strcmp(argv[7], "-o") == 0 &&
      strcmp(argv[8], "lstart=") == 0) {
    return list_all();
  }
  if (argc == 8 && strcmp(argv[1], "-ww") == 0 && strcmp(argv[2], "-p") == 0 &&
      strcmp(argv[4], "-o") == 0 && strcmp(argv[5], "lstart=") == 0 &&
      strcmp(argv[6], "-o") == 0 && strcmp(argv[7], "command=") == 0) {
    char *end;
    long pid = strtol(argv[3], &end, 10);
    if (*end != '\0' || pid <= 0) return 1;
    return show_one((int)pid);
  }
  fprintf(stderr, "paseo-ps: unsupported arguments\n");
  return 2;
}
