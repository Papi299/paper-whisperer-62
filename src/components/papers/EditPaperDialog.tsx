import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useAbstract } from "@/hooks/useAbstract";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { PaperWithTags, Project, Tag } from "@/types/database";
import { isGenericStudyType } from "@/lib/studyTypeUtils";
import { toSafeExternalHref } from "@/lib/externalUrl";
import { Loader2, X, Link as LinkIcon, Check, ChevronsUpDown, FolderOpen, Tags, Trash2, FileText, Upload, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useAttachments, OnAttachmentsChange } from "@/hooks/useAttachments";
import { useTouchSafeInitialFocus } from "@/hooks/useCoarsePointer";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { PaperOrganizationSuggestions } from "@/components/papers/PaperOrganizationSuggestions";
import { parseAnalyzeError, formatQuotaExceededMessage } from "@/lib/analyzeError";
import type { AiQuotaStatus } from "@/hooks/useAiQuota";
import { StudyRecordEntry } from "@/components/papers/study-record/StudyRecordEntry";
import { STUDY_RECORD_COPY } from "@/components/papers/study-record/studyRecordCopy";
import {
  abstractCarriedByPaper,
  buildEditPaperChanges,
  editBaselineFromPaper,
  hasEditPaperChanges,
  resolveEditAbstract,
  type EditAbstractBaseline,
  type EditAbstractLoad,
  type EditPaperBaseline,
  type EditPaperChanges,
} from "@/lib/editPaperDraft";

/**
 * One editing session: the dialog open on one paper
 * (PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B).
 *
 * Invariants:
 *   - A session begins when the dialog opens on a paper, or switches to a
 *     different paper id. Only then is the draft seeded and the baseline taken.
 *     A new object for the SAME paper (a refetch, an optimistic update) never
 *     re-seeds: that would discard the user's edits.
 *   - The baseline is what the form showed when the session began. Save writes
 *     only the fields whose draft differs from it (`buildEditPaperChanges`), so
 *     a value changed elsewhere since then survives a Save that did not edit it.
 *   - The abstract baseline is set at most once per session: from the paper when
 *     the row reliably carries it, otherwise from the first trustworthy read.
 *     Until then the field cannot be edited and Save omits it. A later read never
 *     touches the draft.
 *   - Closing ends the session. A Save or AI analysis that settles afterwards
 *     must not close, overwrite or reset a newer session, so each checks the
 *     live session's token first.
 *   - A failed Save keeps the session and its draft. What it tried to write
 *     becomes unconfirmed: part of it may be stored, so the next Save writes it
 *     again from the form instead of trusting the baseline. An unedited or
 *     restored list goes back as its stored array; `updatePaper` checks an
 *     author list against the stored row before writing it (001C).
 *   - A session opened while a Save of the same paper is still in flight has
 *     that Save's optimistic row as its baseline. If the Save fails, its writes
 *     become this session's unconfirmed writes too.
 */
interface EditSession {
  /** Distinguishes sessions, including two sessions of the same paper. */
  token: number;
  paperId: string;
  baseline: EditPaperBaseline;
  abstract: EditAbstractBaseline;
  /** What failed Saves tried to write; see `buildEditPaperChanges`. */
  unconfirmed: EditPaperChanges;
  /** The in-flight Save this session's baseline came from, by its session token. */
  awaitingSave: number | null;
}

interface EditPaperDialogProps {
  paper: PaperWithTags | null;
  projects: Project[];
  tags: Tag[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Persist the edits. Receives only the fields changed in this editing
   * session: an unchanged column, Tag set or Project set is absent, never sent
   * back as it was. Not called at all when nothing changed; the dialog just
   * closes. After a failed Save, it also receives what that Save tried to
   * write; an unedited list then comes as its stored array, and a keyword list
   * is marked `keywordsAsStored` so it is not canonicalized.
   *
   * Must resolve to `true` only when every requested write has succeeded — the
   * dialog closes on `true` and stays open with the user's edited form values
   * preserved on `false`. The downstream `usePaperMutations.updatePaper`
   * already owns rollback + destructive-toast surfacing for each failure path,
   * so this dialog only needs to read the boolean and decide whether to close.
   */
  onSave: (changes: EditPaperChanges) => Promise<boolean>;
  userId?: string | null;
  onAttachmentsChange?: OnAttachmentsChange;
  /**
   * Read-only AI-request quota status. Advisory only: a known zero intercepts
   * a click before it becomes a doomed request, and an exempt user is never
   * intercepted. Unknown status (loading / failed) never blocks — the server's
   * HTTP 402 is the enforcement boundary for both AI actions in this dialog.
   */
  aiQuotaStatus?: AiQuotaStatus | null;
  /** Re-read the shared quota after an actual invocation (consume or refund). */
  onAiQuotaRefresh?: () => void;
  /**
   * The existing Project/Tag creation mutations, threaded through so
   * "Create & select" reuses the domain authority instead of inserting rows
   * from a suggestion component. Resolve to the entity so the new id can enter
   * this dialog's LOCAL selection; `null` means nothing was created.
   */
  onCreateProject?: (name: string, description?: string | null) => Promise<Project | null>;
  onCreateTag?: (name: string) => Promise<Tag | null>;
  /**
   * EVIDENCE-RECORDS-001C1 — open this paper's Study Record dialog. Edit Paper
   * closes first and asks only once its closing has finished, so the two
   * modals are never stacked. Unsaved edits here are not kept (the entry says
   * so). Absent: no Study Record entry.
   */
  onOpenStudyRecord?: (paper: PaperWithTags) => void;
}

export function EditPaperDialog({
  paper,
  projects,
  tags,
  open,
  onOpenChange,
  onSave,
  userId,
  onAttachmentsChange,
  aiQuotaStatus,
  onAiQuotaRefresh,
  onCreateProject,
  onCreateTag,
  onOpenStudyRecord,
}: EditPaperDialogProps) {
  const [title, setTitle] = useState("");
  const [authors, setAuthors] = useState("");
  const [year, setYear] = useState("");
  const [journal, setJournal] = useState("");
  const [pmid, setPmid] = useState("");
  const [doi, setDoi] = useState("");
  const [abstract, setAbstract] = useState("");
  const [studyType, setStudyType] = useState("");
  const [statisticalMethods, setStatisticalMethods] = useState("");
  const [keywords, setKeywords] = useState("");
  const [driveUrl, setDriveUrl] = useState("");
  const [pubmedUrl, setPubmedUrl] = useState("");
  const [tldr, setTldr] = useState("");
  const [notes, setNotes] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  /**
   * True while a Project/Tag the user asked the suggestion surface to create is
   * still being inserted.
   *
   * It exists to serialize Save behind that insert. "Create & select" cannot add
   * the new id to `selectedProjectIds` until the mutation resolves with a real
   * row, so a Save dispatched inside that window would capture the selection as
   * it was *before* the creation and persist a paper that is not assigned to the
   * Project the user just made — with both clicks having happened in the right
   * order. Network timing must not change what the user's actions meant.
   */
  const [creatingTaxonomy, setCreatingTaxonomy] = useState(false);
  /**
   * Which creation currently holds {@link creatingTaxonomy}.
   *
   * One boolean is shared by every creation the user starts, and this dialog
   * outlives the suggestion surface — Edit Paper stays mounted across a
   * close/reopen while that surface unmounts and remounts. So a creation
   * started for a previous paper, by a previous instance, can still settle
   * after a newer creation has taken the interlock. Without an owner recorded
   * here its release would be indistinguishable from the current creation's,
   * and Save would come back while the newer insert was still in flight —
   * exactly the race the interlock exists to prevent, re-entering through the
   * unlock path instead of the lock path.
   */
  const creationOwnerTokenRef = useRef<number | null>(null);
  /** The paper whose Study Record dialog opens once this dialog has closed. */
  const pendingStudyRecordRef = useRef<PaperWithTags | null>(null);
  const [projectOpen, setProjectOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  // Edit Paper is opened to read a paper at least as often as to retitle it,
  // and Title is the first tabbable element — so on a finger the keyboard
  // covered the form the instant the dialog opened. The heading takes initial
  // focus on a coarse pointer; a mouse still lands in Title.
  const { focusRef: headingRef, onOpenAutoFocus: onDialogAutoFocus } =
    useTouchSafeInitialFocus<HTMLHeadingElement>();
  // Projects and Tags are two Popovers rendered at the same time, so they need
  // two independent refs — one shared ref would point at whichever mounted
  // last. Each focuses its own panel (already `tabIndex={-1}`) on a coarse
  // pointer, leaving the option list readable, and falls through to Radix's
  // CommandInput autofocus on a mouse.
  const { focusRef: projectPopoverRef, onOpenAutoFocus: onProjectPopoverAutoFocus } =
    useTouchSafeInitialFocus<HTMLDivElement>();
  const { focusRef: tagPopoverRef, onOpenAutoFocus: onTagPopoverAutoFocus } =
    useTouchSafeInitialFocus<HTMLDivElement>();

  const { toast } = useToast();

  /** The current editing session; see {@link EditSession} for its invariants. */
  const [session, setSession] = useState<EditSession | null>(null);
  /**
   * The live session's token and paper, or `null` while the dialog is closed.
   * A ref, because the async completions that must check it outlive the render
   * that started them.
   */
  const liveSessionRef = useRef<{ token: number; paperId: string } | null>(null);
  const sessionSeqRef = useRef(0);
  /** The Save in flight, by the session that sent it. `loading` allows one at a time. */
  const inFlightSaveRef = useRef<{ token: number; paperId: string } | null>(null);

  // Fetch abstract on demand — only when dialog is open
  const abstractQuery = useAbstract(open && paper ? paper.id : null, userId);

  // The session that belongs to what is on screen. On the render that opens a
  // paper, before the effect below starts its session, it is `null` or the
  // previous session of that paper; nothing can be clicked in that render, and
  // the effects check the live token.
  const currentSession = open && paper && session?.paperId === paper.id ? session : null;
  const abstractKnown = currentSession?.abstract.known === true;
  /** What the on-demand read means for this session while its abstract is not known yet. */
  const abstractLoad: EditAbstractLoad | null = abstractKnown
    ? null
    : currentSession
      ? resolveEditAbstract(abstractQuery, paper?.has_abstract)
      : { kind: "pending", refetch: false };

  /**
   * True while a *saved* abstract this paper is known to have has not yet been
   * loaded into the draft.
   *
   * The AI organization request is built from the draft, and the effect below
   * writes the loaded abstract into it — so a request dispatched during this
   * window is sent without an abstract the paper actually has, and the arriving
   * text then changes the semantic fingerprint and invalidates the answer. The
   * user would have paid one AI request for a result the dialog itself knew it
   * was about to discard. The eligibility rule cannot catch this on its own:
   * keywords or a study type alone already satisfy it, so the action would look
   * perfectly available.
   *
   * Held while the session's abstract is still `pending` — not yet known from
   * the paper object or a trustworthy read — AND there is something to wait
   * for:
   *   - `has_abstract`: the paper has a saved abstract. A paper without one is
   *     not gated by its first read (the query still runs and resolves to
   *     `null`, and blocking on that would be waiting for nothing);
   *   - or a cached value is being re-read (invalidated, as after a duplicate
   *     merge, or contradicting `has_abstract`), whatever the list row says:
   *     the row's `has_abstract` can be the stale half.
   * A failed read clears it rather than waiting forever.
   *
   * This is draft hydration specifically — not Save, not generation, not quota.
   */
  const abstractHydrating =
    abstractLoad?.kind === "pending" && (!!paper?.has_abstract || abstractQuery.data !== undefined);

  const { attachments, uploading, uploadAttachments, deleteAttachment } = useAttachments(
    paper?.id,
    userId,
    onAttachmentsChange,
  );

  // Start a session when the dialog opens on a paper or moves to another one.
  // A new object for the same paper while open is ignored on purpose.
  const sessionPaperId = open && paper ? paper.id : null;
  useEffect(() => {
    if (sessionPaperId === null || !paper) {
      liveSessionRef.current = null;
      return;
    }
    if (liveSessionRef.current?.paperId === sessionPaperId) return;

    const token = ++sessionSeqRef.current;
    const baseline = editBaselineFromPaper(paper);
    const carried = abstractCarriedByPaper(paper);
    const inFlight = inFlightSaveRef.current;
    liveSessionRef.current = { token, paperId: sessionPaperId };
    setSession({
      token,
      paperId: sessionPaperId,
      baseline,
      abstract: carried ? { known: true, value: carried.value } : { known: false },
      unconfirmed: {},
      awaitingSave: inFlight?.paperId === sessionPaperId ? inFlight.token : null,
    });

    const { fields } = baseline;
    setTitle(fields.title);
    setAuthors(fields.authors);
    setYear(fields.year);
    setJournal(fields.journal);
    setPmid(fields.pmid);
    setDoi(fields.doi);
    setAbstract(carried?.value ?? "");
    setStudyType(fields.studyType);
    setStatisticalMethods(fields.statisticalMethods);
    setKeywords(fields.keywords);
    setDriveUrl(fields.driveUrl);
    setPubmedUrl(fields.pubmedUrl);
    setTldr(fields.tldr);
    setNotes(fields.notes);
    setSelectedProjectIds([...baseline.projectIds]);
    setSelectedTagIds([...baseline.tagIds]);
  }, [sessionPaperId, paper]);

  // The first trustworthy read becomes the session's abstract baseline, and the
  // draft. Hydrating is not an edit, so it is never written back on its own.
  const loadedAbstract = abstractLoad?.kind === "loaded" ? abstractLoad.value : undefined;
  useEffect(() => {
    if (!session || session.abstract.known || loadedAbstract === undefined) return;
    if (liveSessionRef.current?.token !== session.token) return;
    const { token } = session;
    setSession((prev) =>
      prev && prev.token === token && !prev.abstract.known
        ? { ...prev, abstract: { known: true, value: loadedAbstract } }
        : prev,
    );
    setAbstract(loadedAbstract ?? "");
  }, [session, loadedAbstract]);

  // A cached abstract that contradicts the paper (a `null` next to
  // `has_abstract: true`) is re-read once rather than trusted.
  const reReadAbstract = abstractLoad?.kind === "pending" && abstractLoad.refetch;
  const refetchAbstract = abstractQuery.refetch;
  useEffect(() => {
    if (reReadAbstract) void refetchAbstract?.();
  }, [reReadAbstract, refetchAbstract]);

  /**
   * Apply an interlock transition, but only from the creation entitled to make
   * it.
   *
   * Acquiring is unconditional: a newer creation always takes ownership, which
   * is what makes a superseded one's later release a no-op. Releasing is
   * conditional on still being the owner — a stale `false` is dropped rather
   * than obeyed.
   *
   * Stable by construction (no dependencies), so the child can hold it in a ref
   * and call it straight from a click handler.
   */
  const handleCreationPendingChange = useCallback((pending: boolean, token: number) => {
    if (pending) {
      creationOwnerTokenRef.current = token;
      setCreatingTaxonomy(true);
      return;
    }
    if (creationOwnerTokenRef.current !== token) return;
    creationOwnerTokenRef.current = null;
    setCreatingTaxonomy(false);
  }, []);

  const handleSave = async () => {
    if (!paper || !currentSession) return;
    // The Save button is already disabled here; this keeps the invariant local
    // to the function that persists, so no future caller can bypass it.
    if (creatingTaxonomy) return;

    // Only what this session changed, plus what a failed Save left unconfirmed.
    // Untouched authors and keywords are never re-split from the comma-joined
    // text, an abstract that has not loaded is never written, and an unchanged
    // Tag or Project set is not replaced.
    const changes = buildEditPaperChanges(
      currentSession.baseline,
      {
        fields: {
          title,
          authors,
          year,
          journal,
          pmid,
          doi,
          studyType,
          statisticalMethods,
          keywords,
          driveUrl,
          pubmedUrl,
          tldr,
          notes,
        },
        tagIds: selectedTagIds,
        projectIds: selectedProjectIds,
      },
      { baseline: currentSession.abstract, draft: abstract },
      currentSession.unconfirmed,
    );
    if (!hasEditPaperChanges(changes)) {
      onOpenChange(false);
      return;
    }

    const { token, paperId } = currentSession;
    inFlightSaveRef.current = { token, paperId };
    setLoading(true);
    try {
      // Close the dialog only after the update actually succeeds. On any
      // failure path (papers row update, set_paper_tags, set_paper_projects,
      // or missing userId), `onSave` resolves to `false` — the dialog stays
      // open and every edited form field is preserved so the user can
      // correct the issue and retry. The destructive toast is already
      // surfaced by `usePaperMutations.updatePaper`.
      const success = await onSave(changes);
      // Only while this Save's session is still the open one: if the user has
      // closed it meanwhile, and perhaps opened another paper, that newer
      // session is not this Save's to close.
      if (success && liveSessionRef.current?.token === token) {
        onOpenChange(false);
      }
      // The session holding this paper now — this one, or a newer one opened
      // on this Save's optimistic row — learns the outcome. On success that row
      // is what is stored. On failure any part of `changes` may or may not be
      // stored, so it is written again by the next Save.
      setSession((prev) => {
        if (!prev || prev.paperId !== paperId) return prev;
        if (prev.token !== token && prev.awaitingSave !== token) return prev;
        return success
          ? { ...prev, awaitingSave: null }
          : { ...prev, awaitingSave: null, unconfirmed: { ...prev.unconfirmed, ...changes } };
      });
    } finally {
      inFlightSaveRef.current = null;
      setLoading(false);
    }
  };

  /**
   * Positively known to have nothing left. Exempt internal users are NEVER
   * known-zero — their commercial `remaining` can read 0 while the server still
   * allows every request — and an unknown status (loading / failed) is not
   * known-zero either. Shared by both AI actions in this dialog so they cannot
   * disagree about the same allowance.
   */
  const knownZeroAiQuota =
    !!aiQuotaStatus && !aiQuotaStatus.isExempt && aiQuotaStatus.remaining <= 0;

  const toastAiQuotaExhausted = (info: {
    periodType: string | null;
    used: number;
    quota: number;
    resetAt: string | null;
  }) => {
    toast({
      title: "AI requests used up",
      description: formatQuotaExceededMessage(info),
      variant: "destructive",
    });
  };

  /**
   * Local-draft AI analysis. The smart merge below is unchanged: a specific
   * PubMed study type still wins over a generic AI guess, and statistical
   * methods / TLDR still populate the form without saving.
   *
   * What AI-PROJECT-TAG-SUGGESTIONS-001B added is only quota coherence with
   * the suggestion button that now sits in the same dialog and spends the same
   * allowance — a known-zero intercept, a parsed 402, a provider failure kept
   * distinct from a plan wall, and a refresh of the shared indicator after any
   * actual invocation. It is deliberately NOT a rewrite of the analysis path.
   */
  const handleAnalyze = async () => {
    if (!abstract.trim()) return;

    // Known-zero convenience intercept: no request, and no quota refresh —
    // nothing was spent. The server stays authoritative when status is unknown.
    if (knownZeroAiQuota && aiQuotaStatus) {
      toastAiQuotaExhausted(aiQuotaStatus);
      return;
    }

    setAnalyzing(true);
    // Only a real invocation may have consumed or refunded a unit.
    let attempted = false;
    const sessionToken = liveSessionRef.current?.token;
    try {
      const { data: { session: authSession } } = await supabase.auth.getSession();
      attempted = true;
      const { data, error } = await supabase.functions.invoke("analyze-paper", {
        body: { title, abstract },
        headers: { Authorization: `Bearer ${authSession?.access_token}` },
      });
      if (error) throw error;

      // The draft this analysis was asked for may have been closed while the
      // request ran. Its results must not land in another session's draft,
      // where a Save would then write them to a different paper.
      if (liveSessionRef.current?.token !== sessionToken) return;

      // Smart Merge: preserve high-quality PubMed study type over AI guess
      const existingStudyType = paper?.study_type ?? studyType;
      const keptExisting = !isGenericStudyType(existingStudyType);

      if (keptExisting) {
        // Keep existing specific study type from PubMed — don't overwrite
      } else if (data.studyType && data.studyType !== "Not specified") {
        setStudyType(data.studyType);
      }

      if (data.statisticalMethods && data.statisticalMethods !== "Not specified") {
        setStatisticalMethods(data.statisticalMethods);
      }
      if (data.tldr) setTldr(data.tldr);

      toast({
        title: "AI analysis complete",
        description: keptExisting
          ? `TLDR updated. Kept existing study type from PubMed.`
          : undefined,
      });
    } catch (err: unknown) {
      // Read the structured body rather than the generic non-2xx string, so an
      // authoritative 402 and an upstream provider failure stay separable.
      const parsed = await parseAnalyzeError(err);
      if (parsed.kind === "quota_exceeded") {
        toastAiQuotaExhausted(parsed.info);
      } else if (parsed.kind === "provider_failure") {
        // A Gemini 429/503 is NOT the user's plan running out.
        toast({
          title: "AI analysis unavailable",
          description: parsed.message,
          variant: "destructive",
        });
      } else {
        toast({ title: "AI analysis failed", description: parsed.message, variant: "destructive" });
      }
    } finally {
      if (attempted) onAiQuotaRefresh?.();
      setAnalyzing(false);
    }
  };

  const toggleProject = (projectId: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId]
    );
  };

  const toggleTag = (tagId: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId]
    );
  };

  // Add-only counterparts for accepting a suggestion. Deliberately not
  // `toggleProject`: accepting a recommendation the user has already selected
  // would otherwise *remove* it, turning "Select" into an unselect.
  const addProject = (projectId: string) => {
    setSelectedProjectIds((prev) => (prev.includes(projectId) ? prev : [...prev, projectId]));
  };

  const addTag = (tagId: string) => {
    setSelectedTagIds((prev) => (prev.includes(tagId) ? prev : [...prev, tagId]));
  };

  // The keywords the suggestion request carries, parsed exactly as `handleSave`
  // parses them, so what the model sees is what a save would store.
  const parsedKeywords = useMemo(
    () => keywords.split(",").map((k) => k.trim()).filter(Boolean),
    [keywords],
  );

  /**
   * The unsaved draft the suggestion surface reasons about — the four semantic
   * fields the Edge contract accepts and nothing else. Memoized so the
   * staleness fingerprint changes only when one of those four changes, not on
   * every keystroke in Notes.
   */
  const organizationDraft = useMemo(
    () => ({ title, abstract, keywords: parsedKeywords, studyType }),
    [title, abstract, parsedKeywords, studyType],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/*
        Scroll ownership. Previously the shell itself was the scroll owner
        (`max-h-[90vh] overflow-y-auto`), which is unreliable on a phone or
        tablet: `vh` resolves against the *large* viewport, so with the browser
        chrome on screen the shell could be taller than the visible area while
        the element still believed its contents fitted — leaving the bottom of
        the form under the toolbar with little or no scroll range to recover it.

        Now the shell is bounded to the *dynamic* viewport and clips, and one
        deliberate region inside it scrolls. `minmax(0, 1fr)` on the second grid
        row is what lets that region shrink below its content instead of
        overflowing the clip. `90vh` stays in the class as the fallback for
        engines without `dvh`; the inline `90dvh` wins wherever it is supported
        and is simply dropped where it is not.
      */}
      <DialogContent
        className="sm:max-w-4xl max-h-[90vh] grid-rows-[auto_minmax(0,1fr)] overflow-hidden"
        style={{ maxHeight: "90dvh" }}
        onOpenAutoFocus={onDialogAutoFocus}
        onCloseAutoFocus={() => {
          // Focus goes back to where Edit Paper was opened from first, so the
          // Study Record dialog returns it there too when it closes.
          const parked = pendingStudyRecordRef.current;
          pendingStudyRecordRef.current = null;
          if (parked) onOpenStudyRecord?.(parked);
        }}
      >
        <DialogHeader>
          <DialogTitle ref={headingRef} tabIndex={-1} className="outline-none">
            Edit Paper
          </DialogTitle>
        </DialogHeader>

        {/*
          The single vertical scroll owner: the whole long form, the attachments
          and the actions, so no section can become unreachable and the page
          behind the modal is never needed to scroll. `overscroll-contain` stops
          a pan that runs past the end from chaining out to that locked page,
          and `touch-pan-y` states the gesture the region accepts.
        */}
        <div
          data-testid="edit-paper-scroll"
          className="min-h-0 space-y-4 overflow-y-auto overscroll-contain touch-pan-y pr-1"
        >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* ── Column 1: Metadata ── */}
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="title">Title</Label>
              <Input
                id="title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={loading}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="authors">Authors (comma-separated)</Label>
                <Input
                  id="authors"
                  value={authors}
                  onChange={(e) => setAuthors(e.target.value)}
                  disabled={loading}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="year">Year</Label>
                <Input
                  id="year"
                  type="number"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  disabled={loading}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="journal">Journal</Label>
              <Input
                id="journal"
                value={journal}
                onChange={(e) => setJournal(e.target.value)}
                disabled={loading}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="pmid">PMID</Label>
                <Input
                  id="pmid"
                  value={pmid}
                  onChange={(e) => setPmid(e.target.value)}
                  disabled={loading}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="doi">DOI</Label>
                <Input
                  id="doi"
                  value={doi}
                  onChange={(e) => setDoi(e.target.value)}
                  disabled={loading}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="pubmedUrl">PubMed URL</Label>
              <Input
                id="pubmedUrl"
                value={pubmedUrl}
                onChange={(e) => setPubmedUrl(e.target.value)}
                placeholder="https://pubmed.ncbi.nlm.nih.gov/..."
                disabled={loading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="driveUrl" className="flex items-center gap-2">
                <LinkIcon className="h-4 w-4" />
                Cloud Storage URL
              </Label>
              <Input
                id="driveUrl"
                value={driveUrl}
                onChange={(e) => setDriveUrl(e.target.value)}
                placeholder="https://drive.google.com/..., https://dropbox.com/..."
                disabled={loading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="keywords">Keywords (comma-separated)</Label>
              <Input
                id="keywords"
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
                disabled={loading}
              />
            </div>
          </div>

          {/* ── Column 2: Categorization ── */}
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="abstract">Abstract</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1.5"
                  disabled={!abstract.trim() || analyzing || loading}
                  onClick={handleAnalyze}
                >
                  {analyzing ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Analyzing...</>
                  ) : (
                    <><Sparkles className="h-3.5 w-3.5" /> AI Analyze</>
                  )}
                </Button>
              </div>
              {/*
                Editable only once this session knows the saved abstract. An
                unknown one cannot be edited or cleared, and Save leaves it
                as it is — the rest of the form stays usable either way.
              */}
              <Textarea
                id="abstract"
                value={abstract}
                onChange={(e) => setAbstract(e.target.value)}
                rows={5}
                disabled={loading || !abstractKnown}
                placeholder={abstractLoad?.kind === "pending" ? "Loading abstract…" : ""}
                aria-describedby={abstractLoad?.kind === "failed" ? "abstract-unavailable" : undefined}
              />
              {abstractLoad?.kind === "failed" && (
                <div
                  id="abstract-unavailable"
                  role="status"
                  className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
                >
                  <span>Couldn't load the abstract. Saving leaves it unchanged.</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-xs"
                    onClick={() => void abstractQuery.refetch?.()}
                    disabled={loading}
                  >
                    Retry
                  </Button>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="tldr">TL;DR</Label>
              <Input
                id="tldr"
                value={tldr}
                onChange={(e) => setTldr(e.target.value)}
                placeholder="AI-generated summary..."
                disabled={loading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={4}
                placeholder="Personal notes, observations, follow-up questions…"
                disabled={loading}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="studyType">Study Type</Label>
                <Input
                  id="studyType"
                  value={studyType}
                  onChange={(e) => setStudyType(e.target.value)}
                  placeholder="e.g., RCT, Meta-analysis"
                  disabled={loading}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="statisticalMethods">Statistical Methods</Label>
                <Input
                  id="statisticalMethods"
                  value={statisticalMethods}
                  onChange={(e) => setStatisticalMethods(e.target.value)}
                  placeholder="e.g., ANOVA, Regression"
                  disabled={loading}
                />
              </div>
            </div>

            {/*
              AI organization suggestions sit immediately above the Projects
              selector — the categorization controls they feed. Deliberately
              inside this column and inside `edit-paper-scroll`: it introduces
              no second scroll owner, no nested dialog, and no Paper List row
              action. Generation happens only on an explicit click.
            */}
            {paper && (
              <PaperOrganizationSuggestions
                paperId={paper.id}
                draft={organizationDraft}
                projects={projects}
                tags={tags}
                selectedProjectIds={selectedProjectIds}
                selectedTagIds={selectedTagIds}
                onSelectProject={addProject}
                onSelectTag={addTag}
                onCreateProject={onCreateProject}
                onCreateTag={onCreateTag}
                onCreationPendingChange={handleCreationPendingChange}
                quotaStatus={aiQuotaStatus}
                onQuotaRefresh={onAiQuotaRefresh}
                draftHydrating={abstractHydrating}
                disabled={loading}
              />
            )}

            {/* Projects — Searchable Combobox */}
            <div className="space-y-2 relative">
              <Label>Projects</Label>
              <Popover open={projectOpen} onOpenChange={setProjectOpen} modal={true}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-between h-9" disabled={loading}>
                    <span className="flex items-center gap-1.5">
                      <FolderOpen className="h-3.5 w-3.5" />
                      {selectedProjectIds.length > 0
                        ? `${selectedProjectIds.length} project${selectedProjectIds.length !== 1 ? "s" : ""} selected`
                        : "Select projects..."}
                    </span>
                    <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" />
                  </Button>
                </PopoverTrigger>
                {/*
                  Collision avoidance is on: measured at a 1024x768 landscape
                  tablet, the Tags panel below opened at y=732..819 against a
                  768px viewport — 51px of it off the bottom edge — because
                  `avoidCollisions={false}` pinned it under its trigger.
                */}
                <PopoverContent ref={projectPopoverRef} onOpenAutoFocus={onProjectPopoverAutoFocus} className="w-[--radix-popover-trigger-width] p-0" side="bottom" align="start" sideOffset={4} collisionPadding={8} style={{ pointerEvents: 'auto' }}>
                  <Command filter={(value, search) => value.toLowerCase().includes(search.toLowerCase()) ? 1 : 0}>
                    <CommandInput placeholder="Search projects..." aria-label="Search projects" />
                    <CommandList>
                      <CommandEmpty>No projects found.</CommandEmpty>
                      <CommandGroup>
                        {projects.map((project) => (
                          <CommandItem
                            key={project.id}
                            value={project.name}
                            onSelect={() => toggleProject(project.id)}
                          >
                            <Check className={cn("mr-2 h-4 w-4", selectedProjectIds.includes(project.id) ? "opacity-100" : "opacity-0")} />
                            <span className="w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: project.color }} />
                            {project.name}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              {selectedProjectIds.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {selectedProjectIds.map((id) => {
                    const project = projects.find((p) => p.id === id);
                    return project ? (
                      <Badge key={id} variant="outline" className="text-xs flex items-center gap-1 pr-1">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: project.color }} />
                        {project.name}
                        <button
                          type="button"
                          onClick={() => toggleProject(id)}
                          aria-label={`Remove project "${project.name}"`}
                          className="hover:bg-muted rounded p-0.5"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ) : null;
                  })}
                </div>
              )}
            </div>

            {/* Tags — Searchable Combobox */}
            <div className="space-y-2 relative">
              <Label>Tags</Label>
              <Popover open={tagOpen} onOpenChange={setTagOpen} modal={true}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-between h-9" disabled={loading}>
                    <span className="flex items-center gap-1.5">
                      <Tags className="h-3.5 w-3.5" />
                      {selectedTagIds.length > 0
                        ? `${selectedTagIds.length} tag${selectedTagIds.length !== 1 ? "s" : ""} selected`
                        : "Select tags..."}
                    </span>
                    <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent ref={tagPopoverRef} onOpenAutoFocus={onTagPopoverAutoFocus} className="w-[--radix-popover-trigger-width] p-0" side="bottom" align="start" sideOffset={4} collisionPadding={8} style={{ pointerEvents: 'auto' }}>
                  <Command filter={(value, search) => value.toLowerCase().includes(search.toLowerCase()) ? 1 : 0}>
                    <CommandInput placeholder="Search tags..." aria-label="Search tags" />
                    <CommandList>
                      <CommandEmpty>No tags found.</CommandEmpty>
                      <CommandGroup>
                        {tags.map((tag) => (
                          <CommandItem
                            key={tag.id}
                            value={tag.name}
                            onSelect={() => toggleTag(tag.id)}
                          >
                            <Check className={cn("mr-2 h-4 w-4", selectedTagIds.includes(tag.id) ? "opacity-100" : "opacity-0")} />
                            <span className="w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: tag.color }} />
                            {tag.name}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              {selectedTagIds.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {selectedTagIds.map((id) => {
                    const tag = tags.find((t) => t.id === id);
                    return tag ? (
                      <Badge key={id} variant="secondary" className="text-xs flex items-center gap-1 pr-1">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: tag.color }} />
                        {tag.name}
                        <button
                          type="button"
                          onClick={() => toggleTag(id)}
                          aria-label={`Remove tag "${tag.name}"`}
                          className="hover:bg-muted rounded p-0.5"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ) : null;
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ── Study records (EVIDENCE-RECORDS-001C1) ── */}
        {onOpenStudyRecord && paper && (
          <StudyRecordEntry
            className="rounded-md border border-border p-3"
            userId={userId}
            paperId={paper.id}
            enabled={open}
            note={STUDY_RECORD_COPY.entryEditPaperNote}
            onOpen={() => {
              pendingStudyRecordRef.current = paper;
              onOpenChange(false);
            }}
          />
        )}

        {/* ── Visuals & Attachments (full width) ── */}
        {userId && paper && (
          <div className="space-y-3">
            <Label className="flex items-center gap-2 text-sm font-medium">
              <Upload className="h-4 w-4" />
              Visuals &amp; Attachments
            </Label>

            {/* Drop zone */}
            <div
              className={cn(
                "flex flex-col items-center justify-center rounded-md border-2 border-dashed p-6 text-center text-sm text-muted-foreground cursor-pointer transition-colors",
                dragOver ? "border-primary bg-primary/5" : "border-border hover:border-primary/50",
                uploading && "pointer-events-none opacity-60",
              )}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const files = Array.from(e.dataTransfer.files);
                if (files.length > 0) uploadAttachments(files);
              }}
            >
              {uploading ? (
                <><Loader2 className="mb-2 h-5 w-5 animate-spin" /> Uploading…</>
              ) : (
                <>
                  <Upload className="mb-2 h-5 w-5" />
                  <span>Drop files here or <span className="text-primary underline">browse</span></span>
                  <span className="mt-1 text-xs">Images &amp; PDFs · Max 20 MB each</span>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length > 0) uploadAttachments(files);
                e.target.value = "";
              }}
            />

            {/* Thumbnail grid */}
            {attachments.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
                {attachments.map((att) => {
                  // `publicUrl` is a Supabase Storage signed URL, but it falls
                  // back to "" when signing fails; run it through the same
                  // allowlist so only a real http(s) URL becomes a link.
                  const attachmentHref = toSafeExternalHref(att.publicUrl);
                  const thumbnail = att.file_type.startsWith("image/") ? (
                    <img
                      src={att.publicUrl}
                      alt={att.file_name}
                      className="h-20 w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-20 w-full items-center justify-center">
                      <FileText className="h-8 w-8 text-muted-foreground" />
                    </div>
                  );
                  return (
                  <div key={att.id} className="group relative rounded-md border overflow-hidden bg-muted">
                    {attachmentHref ? (
                      <a href={attachmentHref} target="_blank" rel="noopener noreferrer" className="block">
                        {thumbnail}
                      </a>
                    ) : (
                      <div className="block">{thumbnail}</div>
                    )}
                    <p className="truncate px-1 py-0.5 text-[10px] text-muted-foreground">{att.file_name}</p>
                    <button
                      onClick={() => deleteAttachment(att)}
                      className="absolute right-1 top-1 hidden rounded bg-destructive p-0.5 text-destructive-foreground group-hover:flex"
                      title="Delete"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            Cancel
          </Button>
          {/*
            Save waits for an in-flight "Create & select". Cancel deliberately
            does not: creation is an explicit, immediate mutation the user has
            already committed to, and trapping them in the dialog until a
            network call returns would be worse than letting them leave. Nothing
            can be persisted by leaving — `handleSave` is the only path that
            writes the paper, and the creation's completion only touches this
            dialog's local selection, which is re-seeded from the paper on the
            next open.
          */}
          <Button onClick={handleSave} disabled={loading || creatingTaxonomy}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save Changes
          </Button>
        </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
