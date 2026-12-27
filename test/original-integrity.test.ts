import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import manifest from '../original-manifest.json';
import approved from '../approved-original-edits.json';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('four owner-supplied apps, with approved diary and Notes phone layouts', () => {
  it('contains exactly four original app documents and three owner-approved edits', () => {
    const expected = ['diary.html', 'kathaa.html', 'planner.html', 'todo.html'];
    expect(Object.keys(manifest).sort()).toEqual(expected);
    expect(readdirSync(join(process.cwd(), 'src', 'originals')).sort()).toEqual(expected);
    expect(Object.keys(approved).sort()).toEqual(['diary.html','kathaa.html','todo.html']);
    expect(approved['kathaa.html'].baseUploadSha256).toBe(manifest['kathaa.html'].sha256);
    expect(approved['diary.html'].baseUploadSha256).toBe(manifest['diary.html'].sha256);
    expect(approved['todo.html'].baseUploadSha256).toBe(manifest['todo.html'].sha256);
  });
  for (const [file, expected] of Object.entries(manifest)) {
    it(`${file} retains its uploaded original; the approved edits match their hashes`, () => {
      const upload = readFileSync(join(process.cwd(), 'provenance', 'originals', expected.original));
      const source = readFileSync(join(process.cwd(), 'src', 'originals', file));
      // Preserve an independent, unchanged owner-supplied upload and manifest.
      expect(upload.length).toBe(expected.bytes);
      expect(sha(upload)).toBe(expected.sha256);
      if (file === 'diary.html' || file === 'kathaa.html' || file === 'todo.html') {
        expect(source.length).toBe(approved[file].bytes);
        expect(sha(source)).toBe(approved[file].approvedSha256);
        expect(source.equals(upload)).toBe(false);
        if (file === 'todo.html') {
          const text = source.toString('utf8');
          expect(text).toContain("const LS_PREFIX='dharmaTodo::'");
          expect(text).not.toContain('workshopTodoV2::');
          expect(text).not.toContain('workshopSeed();');
          expect(text).toContain('dharmaTodo::');
          expect(text).toContain('sabha-todo-reminder-v1');
        }
        if (file === 'diary.html') {
          const text = source.toString('utf8');
          expect(text).toContain('const RLS=window.localStorage');
          expect(text).toContain("indexedDB.open('akk-db', 1)");
          expect(text).not.toContain('akk-writing-preview-v1::');
        }
      } else {
        expect(source.equals(upload)).toBe(true);
      }
    });
  }
});
