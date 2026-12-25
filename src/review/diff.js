/** Parse changed line numbers from one GitHub PR file's unified diff patch. */
export function parseUnifiedDiffPatch(patch) {
  const addedLines = new Set();
  const deletedLines = new Set();
  const hunks = [];
  if (typeof patch !== 'string' || !patch) return { addedLines, deletedLines, hunks, complete: false };

  let oldLine = 0;
  let newLine = 0;
  let currentHunk = null;
  for (const line of patch.split(/\r?\n/)) {
    const header = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[3]);
      currentHunk = {
        oldStart: oldLine,
        oldCount: Number(header[2] ?? 1),
        newStart: newLine,
        newCount: Number(header[4] ?? 1),
      };
      hunks.push(currentHunk);
      continue;
    }
    if (!currentHunk || line.startsWith('\\')) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      addedLines.add(newLine);
      newLine += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      deletedLines.add(oldLine);
      oldLine += 1;
    } else if (line.startsWith(' ')) {
      oldLine += 1;
      newLine += 1;
    }
  }
  return { addedLines, deletedLines, hunks, complete: hunks.length > 0 };
}

/** Build JSON-safe per-file diff metadata, including exactly commentable lines. */
export function buildChangedLineIndex(files = []) {
  const byPath = new Map();
  for (const file of files) {
    const path = String(file.filename || '').replace(/\\/g, '/');
    if (!path) continue;
    const parsed = parseUnifiedDiffPatch(file.patch);
    byPath.set(path, {
      path,
      status: file.status || 'modified',
      additions: Number(file.additions) || 0,
      deletions: Number(file.deletions) || 0,
      changes: Number(file.changes) || 0,
      previousFilename: file.previous_filename || null,
      patchAvailable: parsed.complete,
      addedLines: [...parsed.addedLines].sort((a, b) => a - b),
      deletedLines: [...parsed.deletedLines].sort((a, b) => a - b),
      hunks: parsed.hunks,
    });
  }
  return byPath;
}

export function isChangedRightLine(changedLineIndex, filePath, line) {
  if (!Number.isInteger(line) || line < 1) return false;
  return changedLineIndex.get(String(filePath).replace(/\\/g, '/'))?.addedLines.includes(line) || false;
}

export function findChangedLineForEvidence(changedLineIndex, evidence) {
  const entry = changedLineIndex.get(String(evidence?.file || '').replace(/\\/g, '/'));
  if (!entry || entry.addedLines.length === 0) return null;
  const startLine = Number.isInteger(evidence.startLine) ? evidence.startLine : Number.isInteger(evidence.line) ? evidence.line : null;
  const endLine = Number.isInteger(evidence.endLine) ? evidence.endLine : startLine;
  if (startLine === null) return null;
  return entry.addedLines.find((line) => line >= startLine && line <= endLine) ?? null;
}

export function summarizeChangedFiles(files = []) {
  const summary = { added: 0, modified: 0, removed: 0, renamed: 0, files: files.length, additions: 0, deletions: 0 };
  for (const file of files) {
    if (file.status === 'added') summary.added += 1;
    else if (file.status === 'removed') summary.removed += 1;
    else if (file.status === 'renamed') summary.renamed += 1;
    else summary.modified += 1;
    summary.additions += Number(file.additions) || 0;
    summary.deletions += Number(file.deletions) || 0;
  }
  return summary;
}
