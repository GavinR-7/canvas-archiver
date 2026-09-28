/**
 * Core domain types.
 *
 * These are the contract a future scheduler consumes, so they are defined
 * before the UI that displays them. Two rules carried over from the Python
 * reference implementation in `cli/`:
 *
 * 1. **Timestamps stay exactly as Canvas returned them** — ISO 8601, UTC, with
 *    the `Z` suffix. Conversion to local time happens at render, never at
 *    storage. Stored data outlives any one machine's timezone setting.
 * 2. **Canvas omits fields as readily as it nulls them.** Every optional field
 *    is `T | null` rather than `T | undefined`, and normalisation collapses
 *    both absence and `null` to `null`, so downstream code has one case.
 */

/** ISO 8601 timestamp in UTC, e.g. `"2026-02-18T04:59:00Z"`. */
export type IsoTimestamp = string;

// --------------------------------------------------------------------------
// Courses
// --------------------------------------------------------------------------

/**
 * A Canvas enrollment term.
 *
 * `code` is the short form (`FA25`, `SP26`) derived from `name`, falling back
 * to the month of `startAt`. The derivation rules are ported from
 * `cli/src/canvas_archiver/terms.py`, which handles the several spellings
 * Canvas produces for one term (`"Fall 2025"`, `"2025FA"`, `"FA25"`).
 */
export interface Term {
  id: number | null;
  name: string | null;
  startAt: IsoTimestamp | null;
  endAt: IsoTimestamp | null;
  /** Short code such as `"FA25"`, or `"NOTERM"` when it cannot be derived. */
  code: string;
}

/** The current user's enrollment state on a course. */
export type EnrollmentState =
  | "active"
  | "completed"
  | "invited"
  | "pending"
  | "unknown";

/** Canvas's own publication state for a course. */
export type CourseWorkflowState =
  | "available"
  | "unpublished"
  | "completed"
  | "deleted"
  | "unknown";

export interface Course {
  id: number;
  /** Full name, e.g. `"Embedded Systems"`. Falls back to `courseCode`. */
  name: string;
  /** Short code, e.g. `"ECE 3140"`. Empty string when Canvas withholds it. */
  courseCode: string;
  term: Term;
  enrollmentState: EnrollmentState;
  workflowState: CourseWorkflowState;
  /**
   * True when Canvas returned the course with `access_restricted_by_date`.
   * Such courses arrive with almost no other fields populated; they are kept
   * and flagged rather than dropped, so the UI can explain an absence instead
   * of silently producing one.
   */
  restricted: boolean;
  /** Absolute URL of the course in the Canvas web UI. */
  htmlUrl: string;
}

// --------------------------------------------------------------------------
// Tasks
// --------------------------------------------------------------------------

/**
 * What kind of thing a task is.
 *
 * The first three are what Canvas produces: the objects that carry a due date.
 * Pages, files and announcements never do, so they are not tasks. `exam` and
 * `other` exist only for tasks the user enters by hand — Canvas has no concept
 * of an exam as a dated object, which is precisely why someone needs to add one.
 */
export type TaskKind = "assignment" | "quiz" | "discussion" | "exam" | "other";

/**
 * Where a task came from.
 *
 * Load-bearing rather than decorative. It decides which submission state may be
 * claimed — "Submitted on Canvas" is a different assertion from "Submitted on
 * Gradescope", and neither may be shortened to "Submitted" — and it decides
 * which of two records for the same piece of work survives deduplication.
 */
export type TaskSource = "canvas" | "gradescope" | "manual";

/** Canvas's `workflow_state` for the current user's submission. */
export type SubmissionWorkflowState =
  | "submitted"
  | "unsubmitted"
  | "graded"
  | "pending_review"
  | "unknown";

/**
 * The current user's submission, from `include[]=submission`.
 *
 * `null` for tasks with no submission concept, and for assignments never
 * attempted. Note that Canvas reports a submission object with
 * `workflow_state: "unsubmitted"` rather than omitting it, so absence and
 * "not yet done" are genuinely different states.
 */
export interface TaskSubmission {
  workflowState: SubmissionWorkflowState;
  submittedAt: IsoTimestamp | null;
  gradedAt: IsoTimestamp | null;
  attempt: number | null;
  score: number | null;
  grade: string | null;
  late: boolean;
  missing: boolean;
  excused: boolean;
}

/**
 * Derived, display-ready status.
 *
 * Computed rather than stored raw, because the answer depends on the current
 * time (an unsubmitted task is only "overdue" once its due date has passed).
 * Recomputed on read; never persisted.
 */
export type TaskStatus =
  | "graded"
  | "submitted"
  /**
   * Submitted, as Gradescope reports it.
   *
   * A separate state rather than a flag on `submitted`, because the two are
   * different claims about different systems and the badge must not be able to
   * say the wrong one. A task deduplicated across both resolves to this, since
   * Gradescope holds the truer record of work handed in there.
   */
  | "submitted-gradescope"
  | "missing"
  | "overdue"
  | "due-soon"
  | "upcoming"
  | "locked"
  | "no-due-date"
  /** A manual task the user has ticked off. Only reachable for `source: "manual"`. */
  | "done";

/**
 * Anything with a due date, normalised across the three Canvas endpoints that
 * produce one.
 *
 * A future scheduler consumes this directly, which is why the scheduling
 * fields are first-class rather than buried in a rendered description.
 */
export interface Task {
  /** Stable composite key, e.g. `"assignment:4821993"`. Unique across kinds. */
  id: string;
  canvasId: number;
  kind: TaskKind;
  source: TaskSource;
  title: string;
  /**
   * Where to open this task. Canvas or Gradescope depending on `source`, and
   * the empty string for a manual task, which has no page anywhere.
   */
  htmlUrl: string;

  courseId: number;
  /** Denormalised so a task list renders without joining against courses. */
  courseName: string;
  courseCode: string;

  /** When it is due. `null` for undated tasks, which Canvas permits. */
  dueAt: IsoTimestamp | null;
  /** When it becomes available. */
  unlockAt: IsoTimestamp | null;
  /** After which submission is refused. Often equals or trails `dueAt`. */
  lockAt: IsoTimestamp | null;
  /**
   * Gradescope's separate late deadline, when it publishes one.
   *
   * Secondary information, never a substitute for `dueAt`. Rendering this as
   * *the* deadline would silently move it — a student who reads "Dec 12" for
   * work due September 14th has been misled by the tool, which is worse than
   * the tool not knowing.
   */
  lateDueAt: IsoTimestamp | null;
  /**
   * The date this task had before the user accepted a correction for it.
   *
   * Set only when a personal due-date override is in force — an instructor announced a
   * change and never updated Canvas. Present so the UI can show *what moved*, rather
   * than silently displaying a date that disagrees with Canvas for no visible reason.
   */
  overriddenFrom?: IsoTimestamp | null;
  /** True when Canvas treats the due date as a whole day, with no time. */
  allDay: boolean;

  pointsPossible: number | null;
  /** e.g. `["online_upload"]`. Empty for quizzes and discussions. */
  submissionTypes: string[];
  /** True when Canvas says the task is currently locked for this user. */
  lockedForUser: boolean;

  submission: TaskSubmission | null;

  /** Fields that exist for only one kind, kept rather than discarded. */
  quiz?: {
    questionCount: number | null;
    timeLimitMinutes: number | null;
    allowedAttempts: number | null;
  };
  discussion?: {
    postedAt: IsoTimestamp | null;
    requireInitialPost: boolean;
  };
  /** Present when `source` is `"gradescope"`. */
  gradescope?: {
    courseId: string;
    /** Gradescope's own status text, verbatim, e.g. `"No Submission"`. */
    statusText: string;
    /** True when Gradescope marks the submission itself as late. */
    submittedLate: boolean;
  };
  /** Present when `source` is `"manual"`. */
  manual?: {
    /** The `OwnTask` id, so an edit knows what to write back to. */
    ownTaskId: string;
    location: string | null;
    notes: string | null;
    done: boolean;
  };
}

// --------------------------------------------------------------------------
// Identity
// --------------------------------------------------------------------------

/** The signed-in Canvas user, from `GET /api/v1/users/self`. */
export interface CanvasUser {
  id: number;
  name: string;
  shortName: string | null;
  avatarUrl: string | null;
}

// --------------------------------------------------------------------------
// Course materials
// --------------------------------------------------------------------------

/**
 * Canvas's `module_item` types, verbatim.
 *
 * Spelled as Canvas spells them so a payload can be matched without
 * translation. `SubHeader` is the odd one out: not content at all, but a label
 * the instructor drops in to group the rows beneath it.
 */
export type ModuleItemType =
  | "File"
  | "Page"
  | "Assignment"
  | "Quiz"
  | "Discussion"
  | "SubHeader"
  | "ExternalUrl"
  | "ExternalTool";

/**
 * The `content_details` payload, which is why we ask Canvas for it.
 *
 * Without it a file has no size and an assignment no due date, and the tree
 * would need an extra request per row to say anything useful.
 */
export interface ModuleItemDetails {
  /** Bytes. Files only, and `null` when Canvas withholds it. */
  size: number | null;
  /** Canvas's stored filename, which can differ from the item title. */
  displayName: string | null;
  /** When it was posted. This is the date the UI shows. */
  createdAt: IsoTimestamp | null;
  updatedAt: IsoTimestamp | null;
  dueAt: IsoTimestamp | null;
  unlockAt: IsoTimestamp | null;
  lockAt: IsoTimestamp | null;
  pointsPossible: number | null;
  lockedForUser: boolean;
  /** Canvas's own explanation when something is locked. Shown verbatim. */
  lockExplanation: string | null;
}

/**
 * One row of a Canvas module.
 *
 * `position` is the instructor's ordering and is obeyed, never second-guessed.
 * `indent` is Canvas's own nesting level (0–5) and is rendered as indentation.
 */
export interface ModuleItem {
  /** The module *item* id — not the id of the content it points at. */
  id: number;
  type: ModuleItemType;
  title: string;
  position: number;
  indent: number;
  /** The row's page in Canvas's UI. Always present. */
  htmlUrl: string;
  /** Id of the underlying file/page/assignment. `null` for SubHeaders. */
  contentId: number | null;
  /** For `Page` rows, the slug needed to fetch the body. */
  pageUrl: string | null;
  /** For `ExternalUrl` / `ExternalTool`, where it points. */
  externalUrl: string | null;
  published: boolean;
  details: ModuleItemDetails | null;
  /**
   * Canvas files linked from inside this item's body.
   *
   * Only populated for `Page` and `Assignment` rows, and only once their bodies
   * have been fetched and parsed. ECE 3250 is the course this exists for: its
   * modules are entirely Pages, and every PDF is a link in a page body, so the
   * Modules API alone reports a course with no files in it.
   *
   * Absent (rather than empty) when the body was never fetched, so "no files in
   * this page" and "we did not look" stay distinguishable.
   */
  embeddedFiles?: EmbeddedFile[];
}

/**
 * A run of rows under one SubHeader, or the run before the first one.
 *
 * Canvas does not model this: a SubHeader is just another row in a flat list,
 * and the grouping is implied by order alone. Reconstructing it is what makes
 * the tree match what the Modules page actually shows.
 */
export interface ModuleSection {
  /** The SubHeader row, or `null` for content before any SubHeader. */
  header: ModuleItem | null;
  items: ModuleItem[];
}

export type ModuleState = "locked" | "unlocked" | "started" | "completed" | "unknown";

export interface CourseModule {
  id: number;
  /** Exactly as the instructor named it. No parsing, no assumptions. */
  name: string;
  position: number;
  published: boolean;
  state: ModuleState;
  unlockAt: IsoTimestamp | null;
  /** Rows grouped by SubHeader, in instructor order. */
  sections: ModuleSection[];
  /** Content rows, excluding SubHeaders. */
  itemCount: number;
}

/**
 * A Canvas file linked from inside a page body or an assignment description.
 *
 * Distinct from `CourseFile`: this is what a link *tells* us about a file — its id
 * and the words the page used for it — not the file's own metadata. Resolving one
 * to a `CourseFile` would mean a request per link, and the id is all a download
 * needs.
 */
export interface EmbeddedFile {
  fileId: number;
  /** The link's own text — what the page calls it. */
  title: string;
  /** Canvas's filename when the markup carries one, else `null`. */
  filename: string | null;
}

/**
 * A file in a course.
 *
 * Note what is absent: the signed download URL. Canvas returns one on the file
 * object and it authorises anyone holding it until it expires, so per D15 it is
 * never cached, stored or logged. A download re-fetches the file to get a live
 * URL at the moment it is needed. See `lib/downloads.ts`.
 */
export interface CourseFile {
  id: number;
  /** Name as Canvas displays it, which may differ from the stored filename. */
  displayName: string;
  filename: string;
  contentType: string;
  /** Bytes, or `null` when Canvas withholds it (locked files). */
  size: number | null;
  /** When it was posted. This is what the UI shows as the date. */
  createdAt: IsoTimestamp | null;
  updatedAt: IsoTimestamp | null;
  htmlUrl: string;
  folderId: number | null;
  locked: boolean;
}

export interface CourseFolder {
  id: number;
  name: string;
  /** Canvas's `full_name`, e.g. `"course files/lectures"`. */
  fullName: string;
  parentFolderId: number | null;
}

/** A node in the Files tab tree. */
export interface FolderNode {
  folder: CourseFolder;
  folders: FolderNode[];
  files: CourseFile[];
}

/** Why a part of a course could not be read. */
export interface ContentGap {
  feature: "modules" | "files" | "folders";
  reason: string;
}

/**
 * Everything renderable for one course.
 *
 * `shape` records which source the tree came from, because the two genuinely
 * differ and the UI says which it is showing rather than pretending otherwise.
 */
export interface CourseContent {
  courseId: number;
  shape: "modules" | "files" | "empty";
  modules: CourseModule[];
  fileTree: FolderNode | null;
  fetchedAt: IsoTimestamp;
  /** Features that returned 403/404, so the UI can explain a gap. */
  gaps: ContentGap[];
}

/** A course announcement, for the side panel's "new since you last looked". */
export interface Announcement {
  id: number;
  courseId: number;
  title: string;
  htmlUrl: string;
  postedAt: IsoTimestamp | null;
}
