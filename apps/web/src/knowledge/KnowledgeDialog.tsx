import { AuthKnowledgeReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ArrowLeftIcon, SearchIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { useEnvironmentScope } from "../state/session";
import type { KnowledgeSurfaceStatus } from "./knowledgeSurface";
import { useKnowledgeSurface } from "./useKnowledgeSurface";

function knowledgeStatusCopy(
  gt: ReturnType<typeof useGT>,
  status: KnowledgeSurfaceStatus,
): string | null {
  switch (status) {
    case "unavailable":
      return gt`Knowledge is unavailable. Logos may be stopped, or this session is not authorized for local knowledge access.`;
    case "access-revoked":
      return gt`Access to knowledge was revoked. Pair with Logos again to search.`;
    case "incompatible-version":
      return gt`The Logos knowledge contract version is incompatible with this app.`;
    case "disabled":
      return gt`Knowledge search is disabled on this server.`;
    case "not-paired":
      return gt`Pair Techne with Logos to search your knowledge.`;
    default:
      return null;
  }
}

function operationState(error: unknown): KnowledgeSurfaceStatus {
  if (
    error !== null &&
    typeof error === "object" &&
    "_tag" in error &&
    (error as { readonly _tag?: unknown })._tag === "KnowledgeOperationError" &&
    "state" in error &&
    typeof (error as { readonly state?: unknown }).state === "string"
  ) {
    return (error as { readonly state: KnowledgeSurfaceStatus }).state;
  }
  return "unavailable";
}

export function KnowledgeDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const permitted = useEnvironmentScope(props.environmentId, AuthKnowledgeReadScope);
  const { surface, snapshot, refreshStatus, pair } = useKnowledgeSurface(props.environmentId);
  const [serverStatus, setServerStatus] = useState<KnowledgeSurfaceStatus>("idle");
  const [certificate, setCertificate] = useState("");
  const [code, setCode] = useState("");
  const [pairing, setPairing] = useState(false);
  const [query, setQuery] = useState("");
  const [openedDismissed, setOpenedDismissed] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the server knowledge status when the dialog opens
  useEffect(() => {
    let live = true;
    void refreshStatus()
      .then((status) => {
        if (live) setServerStatus(status);
      })
      .catch(() => {
        if (live) setServerStatus("unavailable");
      });
    return () => {
      live = false;
    };
  }, [refreshStatus]);

  const submitPair = () => {
    const bundle = { certificate, code };
    // The pairing code is never retained after submission.
    setCertificate("");
    setCode("");
    setPairing(true);
    void pair(bundle)
      .then((status) => {
        setServerStatus(status);
        // A successful (re-)pair resets any revoked/failed surface state so the
        // search box returns; a fresh search re-checks authorization server-side.
        if (status === "ready") surface.close();
      })
      .catch((error: unknown) => setServerStatus(operationState(error)))
      .finally(() => setPairing(false));
  };

  const submitSearch = () => {
    setOpenedDismissed(false);
    void surface.search(query);
  };

  const banner =
    knowledgeStatusCopy(gt, snapshot.status) ??
    (snapshot.status === "idle" ? knowledgeStatusCopy(gt, serverStatus) : null);
  // Re-pairing is also the recovery path after revocation or a lost pairing, which
  // surface as snapshot statuses without the mount-time server status changing.
  const showPairing =
    permitted &&
    snapshot.status !== "ready" &&
    (serverStatus === "not-paired" ||
      snapshot.status === "not-paired" ||
      snapshot.status === "access-revoked");
  const opened = openedDismissed ? null : snapshot.opened;

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) props.onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{gt`Knowledge search`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {!permitted ? (
            <p className="text-sm text-muted-foreground">
              {gt`Knowledge search is only available from the desktop app's local session.`}
            </p>
          ) : showPairing ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {gt`Paste the pairing bundle from Logos to connect this app.`}
              </p>
              <label className="block space-y-1 text-sm">
                <span>{gt`Certificate`}</span>
                <textarea
                  aria-label={gt`Logos certificate`}
                  className="w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  rows={4}
                  value={certificate}
                  onChange={(event) => setCertificate(event.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>{gt`Pairing code`}</span>
                <Input
                  aria-label={gt`Pairing code`}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </label>
              <Button
                type="button"
                disabled={pairing || certificate.trim() === "" || code.trim() === ""}
                onClick={submitPair}
              >
                {gt`Pair with Logos`}
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitSearch();
                }}
              >
                <Input
                  aria-label={gt`Search knowledge`}
                  placeholder={gt`Search your knowledge`}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <Button type="submit" disabled={query.trim() === ""}>
                  <SearchIcon aria-hidden="true" />
                  {gt`Search`}
                </Button>
              </form>
              {banner !== null ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {banner}
                </p>
              ) : null}
              {opened !== null ? (
                <div className="space-y-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setOpenedDismissed(true)}
                  >
                    <ArrowLeftIcon aria-hidden="true" />
                    {gt`Back to results`}
                  </Button>
                  <h3 className="text-sm font-medium">{opened.title}</h3>
                  <p className="whitespace-pre-wrap text-sm">{opened.text}</p>
                </div>
              ) : snapshot.status === "ready" ? (
                snapshot.hits.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{gt`No results.`}</p>
                ) : (
                  <ul className="space-y-2">
                    {snapshot.hits.map((hit) => (
                      <li
                        key={JSON.stringify(hit.citation)}
                        className="space-y-1 rounded-md border border-border p-3"
                      >
                        <p className="text-sm font-medium">{hit.title}</p>
                        <p className="text-sm text-muted-foreground">{hit.excerpt}</p>
                        <p className="font-mono text-xs text-muted-foreground">
                          {gt`Revision ${{ revision: hit.citation.revisionId }} · ${{ processor: hit.citation.processorKey }} · bytes ${{ offset: hit.citation.locator.byteOffset }}–${{ end: hit.citation.locator.byteOffset + hit.citation.locator.byteLength }}`}
                        </p>
                        <p className="font-mono text-3xs break-all text-muted-foreground">
                          {gt`Source ${{ source: hit.citation.sourceId }} · Item ${{ item: hit.citation.itemId }} · Source digest ${{ digest: hit.citation.sourceDigest }} · Text digest ${{ textDigest: hit.citation.textDigest }}`}
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={gt`Open ${{ title: hit.title }}`}
                          onClick={() => {
                            setOpenedDismissed(false);
                            void surface.open(hit.citation);
                          }}
                        >
                          {gt`Open`}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
            </div>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
