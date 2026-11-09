// The `ps` for processes running under the Seatbelt sandbox: /bin/ps is setuid root and
// sandbox-exec refuses to exec setuid binaries, so the launcher puts this helper on PATH as
// $PASEO_HOME/bin/ps and points PASEO_PS_HELPER at it.
//
// The daemon owns two invocations, and their stdout is a contract other code parses by column
// offset:
//
//   paseo-ps -A -ww -o pid= -o ppid= -o lstart=
//   paseo-ps -ww -p <pid> -o lstart= -o command=
//
// `lstart` stays localtime_r + "%a %b %e %H:%M:%S %Y" so process identities keep comparing
// equal across readers. Everything else is a best-effort BSD `ps` subset for the shapes an agent
// actually types: bare ps, ps aux, ps -ax, ps -A, ps -ef, ps -p <pids>, ps -o <columns>,
// ps -u <user>. Unsupported arguments fail loudly instead of printing a plausible-looking table.
//
// kinfo_proc through sysctl is readable for every process without privileges; proc_pidinfo is
// not (it fails for other users' processes, which `ps -A` lists), so CPU time, %cpu, %mem, RSS
// and VSZ are reported as zero rather than invented - see the column printers below.

#include <pwd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/param.h>
#include <sys/proc.h>
#include <sys/stat.h>
#include <sys/sysctl.h>
#include <time.h>
#include <unistd.h>

#define MAX_COLUMNS 24
#define MAX_PIDS 256
#define MAX_UIDS 32
#define COMMAND_SIZE 8192

static const char *const GUIDANCE =
    "ps is unavailable in the Paseo sandbox; try `pgrep -fl <pattern>`, `lsof`, or `sysctl`.\n";

// ---------------------------------------------------------------------------------------------
// Process table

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

// ---------------------------------------------------------------------------------------------
// Columns

enum column_id {
  COL_PID,
  COL_PPID,
  COL_UID,
  COL_USER,
  COL_PGID,
  COL_STATE,
  COL_TTY,
  COL_TT,
  COL_TIME,
  COL_LSTART,
  COL_START,
  COL_COMMAND,
  COL_COMM,
  COL_RSS,
  COL_VSZ,
  COL_PCPU,
  COL_PMEM,
  COL_CPU,
};

struct column_def {
  enum column_id id;
  const char *name;
  const char *header;
  int width;
  int left;
};

// Widths and headers follow /bin/ps (adv_cmds keyword.c) except lstart, which is 24 here: the
// daemon slices that column at a fixed offset, so it must not be padded out to ps's 28.
static const struct column_def COLUMN_DEFS[] = {
    {COL_PID, "pid", "PID", 5, 0},
    {COL_PPID, "ppid", "PPID", 5, 0},
    {COL_UID, "uid", "UID", 5, 0},
    {COL_USER, "user", "USER", 16, 1},
    {COL_PGID, "pgid", "PGID", 5, 0},
    {COL_STATE, "state", "STAT", 4, 0},
    {COL_TTY, "tty", "TTY", 8, 1},
    {COL_TT, "tt", "TT ", 5, 0},
    {COL_TIME, "time", "TIME", 9, 0},
    {COL_LSTART, "lstart", "STARTED", 24, 1},
    {COL_START, "start", "STARTED", 7, 1},
    {COL_COMMAND, "command", "COMMAND", 16, 1},
    {COL_COMM, "comm", "COMM", 16, 1},
    {COL_RSS, "rss", "RSS", 6, 0},
    {COL_VSZ, "vsz", "VSZ", 8, 0},
    {COL_PCPU, "%cpu", "%CPU", 5, 0},
    {COL_PMEM, "%mem", "%MEM", 4, 0},
    {COL_CPU, "cpu", "CPU", 3, 0},
};

static const size_t COLUMN_DEF_COUNT = sizeof(COLUMN_DEFS) / sizeof(COLUMN_DEFS[0]);

struct column {
  const struct column_def *def;
  char header[32];
};

struct row {
  const struct kinfo_proc *proc;
  char state[8];
  char user[32];
  char tty[32];
  char tt[8];
  char lstart[32];
  char start[16];
  char command[COMMAND_SIZE];
  int have_command;
};

// ---------------------------------------------------------------------------------------------
// Field formatting

static void format_lstart(time_t seconds, char *out, size_t out_size) {
  struct tm tm;
  localtime_r(&seconds, &tm);
  strftime(out, out_size, "%a %b %e %H:%M:%S %Y", &tm);
}

// Same three shapes as ps: clock time for today, weekday within the week, date beyond that.
static int locale_has_ampm(void) {
  static int cached = -1;
  if (cached < 0) {
    char sample[8] = "";
    time_t now = time(NULL);
    struct tm tm;
    localtime_r(&now, &tm);
    strftime(sample, sizeof(sample), "%p", &tm);
    cached = sample[0] != '\0';
  }
  return cached;
}

static void format_start(time_t seconds, time_t now, char *out, size_t out_size) {
  struct tm tm;
  localtime_r(&seconds, &tm);
  int ampm = locale_has_ampm();
  if (now - seconds < 24 * 3600) {
    strftime(out, out_size, ampm ? "%l:%M%p" : "%k:%M  ", &tm);
  } else if (now - seconds < 7 * 86400) {
    strftime(out, out_size, ampm ? "%a%I%p" : "%a%H  ", &tm);
  } else {
    strftime(out, out_size, "%e%b%y", &tm);
  }
}

// p_stat gives the run state but not the Mach thread state ps prints as I (idle) or U
// (uninterruptible wait); those two read as S here.
static void format_state(const struct kinfo_proc *proc, char *out, size_t out_size) {
  size_t used = 0;
  int flag = proc->kp_proc.p_flag;
  switch (proc->kp_proc.p_stat) {
    case SIDL:
      out[used++] = 'I';
      break;
    case SRUN:
      out[used++] = 'R';
      break;
    case SSTOP:
      out[used++] = 'T';
      break;
    case SZOMB:
      out[used++] = 'Z';
      break;
    default:
      out[used++] = 'S';
      break;
  }
  if (proc->kp_proc.p_nice < 0) {
    out[used++] = '<';
  } else if (proc->kp_proc.p_nice > 0) {
    out[used++] = 'N';
  }
  if (flag & P_TRACED) out[used++] = 'X';
  if ((flag & P_WEXIT) && proc->kp_proc.p_stat != SZOMB) out[used++] = 'E';
  if (flag & P_PPWAIT) out[used++] = 'V';
  if (flag & P_SYSTEM) out[used++] = 'L';
  if (proc->kp_eproc.e_flag & EPROC_SLEADER) out[used++] = 's';
  if ((flag & P_CONTROLT) && proc->kp_eproc.e_pgid == proc->kp_eproc.e_tpgid) out[used++] = '+';
  out[used < out_size ? used : out_size - 1] = '\0';
}

static void format_tty(dev_t device, char *out, size_t out_size) {
  const char *name = device == NODEV ? NULL : devname(device, S_IFCHR);
  snprintf(out, out_size, "%s", name ? name : "??");
}

// ps abbreviates /dev/ttys001 as s001 and /dev/cuausbserial as usbserial.
static void format_tt(dev_t device, char *out, size_t out_size) {
  const char *name = device == NODEV ? NULL : devname(device, S_IFCHR);
  if (!name) {
    snprintf(out, out_size, "??");
    return;
  }
  if (strncmp(name, "tty", 3) == 0 || strncmp(name, "cua", 3) == 0) name += 3;
  snprintf(out, out_size, "%s", name);
}

static void format_user(uid_t uid, char *out, size_t out_size) {
  struct passwd *entry = getpwuid(uid);
  snprintf(out, out_size, "%s", entry ? entry->pw_name : "UNKNOWN");
}

// argv joined by spaces, as `ps -o command=` prints it. Empty when it cannot be read: KERN_PROCARGS2
// is refused across uids, and the setuid /bin/ps that does read them cannot run here.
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

static void fill_row(struct row *row, time_t now) {
  const struct kinfo_proc *proc = row->proc;
  format_state(proc, row->state, sizeof(row->state));
  format_user(proc->kp_eproc.e_ucred.cr_uid, row->user, sizeof(row->user));
  format_tty(proc->kp_eproc.e_tdev, row->tty, sizeof(row->tty));
  format_tt(proc->kp_eproc.e_tdev, row->tt, sizeof(row->tt));
  time_t started = (time_t)proc->kp_proc.p_un.__p_starttime.tv_sec;
  format_lstart(started, row->lstart, sizeof(row->lstart));
  format_start(started, now, row->start, sizeof(row->start));
}

// Empty when the argument list cannot be read, which is every process owned by another user:
// KERN_PROCARGS2 is refused across uids, and the setuid /bin/ps that does read them cannot run
// here. ps substitutes a bracketed command name in that case; this prints nothing, because the
// daemon's `-o command=` identity string has always been the raw argument list.
static const char *command_of(struct row *row) {
  if (!row->have_command) {
    row->have_command = 1;
    command_line(row->proc->kp_proc.p_pid, row->command, sizeof(row->command));
  }
  return row->command;
}

// ---------------------------------------------------------------------------------------------
// Printing

static void print_text(int width, int left, const char *text, int last, int raw_when_last) {
  if (last && raw_when_last) {
    fputs(text, stdout);
    return;
  }
  printf(left ? "%-*.*s" : "%*.*s", width, width, text);
}

// tt is the one column that reserves its last character for ps's "the tty was revoked" marker.
static void print_tt(const struct row *row, int width, int last) {
  char marker = (row->proc->kp_eproc.e_flag & EPROC_CTTY) ? ' ' : '-';
  if (!last && row->tt[0] == '?' && row->tt[1] == '?') {
    printf("%*s ", width - 1, "??");
    return;
  }
  printf("%*.*s%c", width - 1, width - 1, row->tt, marker);
}

static void print_cell(const struct column *column, struct row *row, int last) {
  const struct column_def *def = column->def;
  const struct kinfo_proc *proc = row->proc;
  switch (def->id) {
    case COL_PID:
      printf("%*d", def->width, proc->kp_proc.p_pid);
      return;
    case COL_PPID:
      printf("%*d", def->width, proc->kp_eproc.e_ppid);
      return;
    case COL_PGID:
      printf("%*d", def->width, proc->kp_eproc.e_pgid);
      return;
    case COL_UID:
      printf("%*u", def->width, (unsigned)proc->kp_eproc.e_ucred.cr_uid);
      return;
    case COL_USER:
      print_text(def->width, def->left, row->user, last, 0);
      return;
    case COL_STATE:
      print_text(def->width, def->left, row->state, last, 0);
      return;
    case COL_TTY:
      print_text(def->width, def->left, row->tty, last, 0);
      return;
    case COL_TT:
      print_tt(row, def->width, last);
      return;
    case COL_LSTART:
      print_text(def->width, def->left, row->lstart, last, 0);
      return;
    case COL_START:
      print_text(def->width, def->left, row->start, last, 0);
      return;
    case COL_COMMAND:
      print_text(def->width, def->left, command_of(row), last, 1);
      return;
    case COL_COMM:
      print_text(def->width, def->left, proc->kp_proc.p_comm, last, 1);
      return;
    // Zero rather than a guess: kinfo_proc carries no CPU accounting and no resident set size,
    // and proc_pidinfo - what ps itself reads - cannot see other users' processes.
    case COL_TIME:
      printf("%*s", def->width, "  0:00.00");
      return;
    case COL_RSS:
      printf("%*d", def->width, 0);
      return;
    case COL_VSZ:
      printf("%*d", def->width, 0);
      return;
    case COL_PCPU:
      printf("%*.1f", def->width, 0.0);
      return;
    case COL_PMEM:
      printf("%*.1f", def->width, 0.0);
      return;
    // Decayed CPU usage; the kernel leaves the field at zero for sysctl readers.
    case COL_CPU:
      printf("%*u", def->width, proc->kp_proc.p_estcpu);
      return;
  }
}

static void print_header(const struct column *columns, int count) {
  int any = 0;
  for (int i = 0; i < count; i++) {
    if (columns[i].header[0] != '\0') any = 1;
  }
  if (!any) return;  // every keyword ended in '='.
  for (int i = 0; i < count; i++) {
    const struct column_def *def = columns[i].def;
    int last = i + 1 == count;
    // ps prints a right-justified header at its width even in the last column, and a
    // left-justified one unpadded.
    if (last && def->left) {
      fputs(columns[i].header, stdout);
      break;
    }
    printf(def->left ? "%-*s" : "%*s", def->width, columns[i].header);
    if (!last) putchar(' ');
  }
  putchar('\n');
}

static void print_row(const struct column *columns, int count, struct row *row) {
  for (int i = 0; i < count; i++) {
    print_cell(&columns[i], row, i + 1 == count);
    if (i + 1 < count) putchar(' ');
  }
  putchar('\n');
}

// ---------------------------------------------------------------------------------------------
// Arguments

struct options {
  int show_all;
  int full_format;
  int user_format;
  int exclude_session_leaders;
  int only_with_tty;
  pid_t pids[MAX_PIDS];
  int pid_count;
  uid_t effective_uids[MAX_UIDS];
  int effective_uid_count;
  uid_t real_uids[MAX_UIDS];
  int real_uid_count;
  struct column columns[MAX_COLUMNS];
  int column_count;
};

static const struct column_def *find_column_def(const char *name) {
  for (size_t i = 0; i < COLUMN_DEF_COUNT; i++) {
    if (strcmp(COLUMN_DEFS[i].name, name) == 0) return &COLUMN_DEFS[i];
  }
  // Aliases ps accepts for the keywords this helper knows.
  if (strcmp(name, "stat") == 0) return find_column_def("state");
  if (strcmp(name, "args") == 0) return find_column_def("command");
  return NULL;
}

static int add_column(struct options *options, const struct column_def *def, const char *header) {
  if (options->column_count >= MAX_COLUMNS) return 0;
  struct column *column = &options->columns[options->column_count++];
  column->def = def;
  snprintf(column->header, sizeof(column->header), "%s", header ? header : def->header);
  return 1;
}

static int parse_column_list(struct options *options, const char *spec) {
  char buffer[MAX_COLUMNS * 32];
  if (snprintf(buffer, sizeof(buffer), "%s", spec) >= (int)sizeof(buffer)) return 0;
  char *cursor = buffer;
  while (*cursor) {
    while (*cursor == ',' || *cursor == ' ') cursor++;
    if (!*cursor) break;
    char *field = cursor;
    while (*cursor && *cursor != ',' && *cursor != ' ') cursor++;
    if (*cursor) *cursor++ = '\0';
    char *header = strchr(field, '=');
    if (header) *header++ = '\0';
    const struct column_def *def = find_column_def(field);
    if (!def || !add_column(options, def, header)) return 0;
  }
  return options->column_count > 0;
}

static int parse_pid_list(struct options *options, const char *spec) {
  char buffer[1024];
  if (snprintf(buffer, sizeof(buffer), "%s", spec) >= (int)sizeof(buffer)) return 0;
  char *cursor = buffer;
  int found = 0;
  while (*cursor) {
    while (*cursor == ',' || *cursor == ' ') cursor++;
    if (!*cursor) break;
    char *end = NULL;
    long pid = strtol(cursor, &end, 10);
    if (end == cursor || pid <= 0 || pid > 999999) return 0;
    if (options->pid_count >= MAX_PIDS) return 0;
    options->pids[options->pid_count++] = (pid_t)pid;
    found++;
    cursor = end;
  }
  return found > 0;
}

// Names resolve through getpwnam, numbers are uids; both are what `ps -u` and `ps -U` take.
static int parse_uid_list(uid_t *uids, int *count, const char *spec) {
  char buffer[1024];
  if (snprintf(buffer, sizeof(buffer), "%s", spec) >= (int)sizeof(buffer)) return 0;
  char *cursor = buffer;
  int found = 0;
  while (*cursor) {
    while (*cursor == ',' || *cursor == ' ') cursor++;
    if (!*cursor) break;
    char *field = cursor;
    while (*cursor && *cursor != ',' && *cursor != ' ') cursor++;
    if (*cursor) *cursor++ = '\0';
    uid_t uid;
    struct passwd *entry = getpwnam(field);
    if (entry) {
      uid = entry->pw_uid;
    } else {
      char *end = NULL;
      long value = strtol(field, &end, 10);
      if (end == field || *end != '\0' || value < 0) return 0;
      uid = (uid_t)value;
    }
    if (*count >= MAX_UIDS) return 0;
    uids[(*count)++] = uid;
    found++;
  }
  return found > 0;
}

static int is_pid_list_token(const char *token) {
  int digits = 0;
  for (const char *cursor = token; *cursor; cursor++) {
    if (*cursor >= '0' && *cursor <= '9') {
      digits = 1;
      continue;
    }
    if (*cursor != ',') return 0;
  }
  return digits;
}

// ps accepts options without a leading '-', which is how `ps aux` reaches the user format.
static int fail_unsupported(void) {
  fprintf(stderr, "paseo-ps: unsupported arguments\n");
  fputs(GUIDANCE, stderr);
  return 2;
}

// Returns 0 on success, 2 for anything this helper does not answer.
static int parse_arguments(int argc, char **argv, struct options *options) {
  for (int index = 1; index < argc; index++) {
    const char *token = argv[index];
    size_t length = strlen(token);
    if (length == 0 || (length == 1 && token[0] == '-')) return fail_unsupported();
    int dashless = token[0] != '-';
    // ps takes bare pids as positional arguments; `aux` is the option cluster case below.
    if (dashless && is_pid_list_token(token)) {
      if (!parse_pid_list(options, token)) return fail_unsupported();
      continue;
    }
    size_t position = dashless ? 0 : 1;
    for (; position < length; position++) {
      char flag = token[position];
      switch (flag) {
        case 'A':
        case 'a':
        case 'e':
        case 'x':
          options->show_all = 1;
          break;
        case 'w':  // never truncate: columns are always printed in full
          break;
        case 'X':
          options->only_with_tty = 1;
          break;
        case 'f':
          options->full_format = 1;
          break;
        case 'd':
          options->exclude_session_leaders = 1;
          break;
        case 'r':  // sort by CPU usage; with no CPU accounting this stays pid order
        case 'S':
        case 'C':
        case 'h':
          break;
        case 'u':
          // `ps aux` spells the user format as a bare `u`; a lone `-u <user>` is ps's legacy
          // effective-uid filter.
          if (dashless || position + 1 < length || index + 1 >= argc) {
            options->user_format = 1;
            break;
          }
          index++;
          if (!parse_uid_list(options->effective_uids, &options->effective_uid_count, argv[index]))
            return fail_unsupported();
          break;
        case 'U': {
          const char *value;
          if (position + 1 < length) {
            value = token + position + 1;
            position = length;
          } else if (index + 1 < argc) {
            value = argv[++index];
          } else {
            return fail_unsupported();
          }
          if (!parse_uid_list(options->real_uids, &options->real_uid_count, value))
            return fail_unsupported();
          break;
        }
        case 'p':
        case 'o': {
          const char *value;
          if (position + 1 < length) {
            value = token + position + 1;
            position = length;
          } else if (index + 1 < argc) {
            value = argv[++index];
          } else {
            return fail_unsupported();
          }
          int parsed = flag == 'p' ? parse_pid_list(options, value)
                                   : parse_column_list(options, value);
          if (!parsed) return fail_unsupported();
          break;
        }
        default:
          return fail_unsupported();
      }
    }
  }
  return 0;
}

// ps prints a different column set per style flag; these are the same keyword lists.
static int apply_default_columns(struct options *options) {
  const char *spec;
  if (options->column_count > 0) return 1;
  if (options->user_format) {
    spec = "user,pid,%cpu,%mem,vsz,rss,tt,state,start,time,command";
  } else if (options->full_format) {
    spec = options->effective_uid_count > 0
               ? "user,pid,ppid,cpu=C,start=STIME,tty,time,command=CMD"
               : "uid,pid,ppid,cpu=C,start=STIME,tty,time,command=CMD";
  } else {
    spec = "pid,tty,time,command=CMD";
  }
  return parse_column_list(options, spec);
}

// ---------------------------------------------------------------------------------------------
// Selection and ordering

static int uid_in_list(uid_t uid, const uid_t *list, int count) {
  for (int i = 0; i < count; i++) {
    if (list[i] == uid) return 1;
  }
  return 0;
}

static int pid_in_list(pid_t pid, const struct options *options) {
  for (int i = 0; i < options->pid_count; i++) {
    if (options->pids[i] == pid) return 1;
  }
  return 0;
}

static int keep_process(const struct kinfo_proc *proc, const struct options *options) {
  if (proc->kp_proc.p_pid <= 0) return 0;
  if (options->exclude_session_leaders && proc->kp_proc.p_pid == proc->kp_eproc.e_pgid) return 0;
  if (options->only_with_tty && (proc->kp_eproc.e_tdev == NODEV ||
                                 (proc->kp_proc.p_flag & P_CONTROLT) == 0))
    return 0;
  // A pid the caller named is always shown, as ps does before applying the tty filters.
  if (options->pid_count > 0 && pid_in_list(proc->kp_proc.p_pid, options)) return 1;
  if (options->effective_uid_count > 0 &&
      uid_in_list(proc->kp_eproc.e_ucred.cr_uid, options->effective_uids,
                  options->effective_uid_count))
    return 1;
  if (options->real_uid_count > 0 &&
      uid_in_list(proc->kp_eproc.e_pcred.p_ruid, options->real_uids, options->real_uid_count))
    return 1;
  if (options->show_all) return 1;
  if (options->pid_count > 0 || options->effective_uid_count > 0 || options->real_uid_count > 0)
    return 0;
  return proc->kp_eproc.e_ucred.cr_uid == getuid();
}

static int compare_rows(const void *left, const void *right) {
  const struct row *a = left;
  const struct row *b = right;
  dev_t a_tty = a->proc->kp_eproc.e_tdev;
  dev_t b_tty = b->proc->kp_eproc.e_tdev;
  if (a_tty != b_tty) return a_tty < b_tty ? -1 : 1;
  pid_t a_pid = a->proc->kp_proc.p_pid;
  pid_t b_pid = b->proc->kp_proc.p_pid;
  if (a_pid != b_pid) return a_pid < b_pid ? -1 : 1;
  return 0;
}

// The daemon reads this table into a pid-keyed map, and its stdout is held byte-for-byte to the
// pre-subset helper, so the kernel's sysctl order is kept for exactly that invocation.
static int is_daemon_table_query(int argc, char **argv) {
  static const char *const expected[] = {"-A", "-ww", "-o", "pid=", "-o", "ppid=", "-o", "lstart="};
  int count = (int)(sizeof(expected) / sizeof(expected[0]));
  if (argc != count + 1) return 0;
  for (int i = 0; i < count; i++) {
    if (strcmp(argv[i + 1], expected[i]) != 0) return 0;
  }
  return 1;
}

int main(int argc, char **argv) {
  struct options options;
  memset(&options, 0, sizeof(options));
  if (parse_arguments(argc, argv, &options) != 0) return 2;
  if (!apply_default_columns(&options)) return fail_unsupported();

  size_t count = 0;
  struct kinfo_proc *list = read_processes(&count);
  if (!list) return 1;

  struct row *rows = calloc(count, sizeof(*rows));
  if (!rows) {
    free(list);
    return 1;
  }

  time_t now = time(NULL);
  size_t kept = 0;
  for (size_t i = 0; i < count; i++) {
    if (!keep_process(&list[i], &options)) continue;
    rows[kept].proc = &list[i];
    fill_row(&rows[kept], now);
    kept++;
  }
  if (!is_daemon_table_query(argc, argv)) qsort(rows, kept, sizeof(*rows), compare_rows);

  print_header(options.columns, options.column_count);
  for (size_t i = 0; i < kept; i++) print_row(options.columns, options.column_count, &rows[i]);

  free(rows);
  free(list);
  return kept > 0 ? 0 : 1;
}
