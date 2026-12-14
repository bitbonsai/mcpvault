import { describe, it, expect } from 'vitest';
import { generateObsidianUri } from './uri.js';

const open = (p: string) => `obsidian://open?path=${encodeURIComponent(p)}`;

describe('generateObsidianUri', () => {
  it('opens a note by absolute path', () => {
    expect(generateObsidianUri('/Users/test/vault', 'folder/note.md')).toBe(open('/Users/test/vault/folder/note'));
    expect(generateObsidianUri('/Users/test/vault', 'folder/note.md')).toBe('obsidian://open?path=%2FUsers%2Ftest%2Fvault%2Ffolder%2Fnote');
  });

  it('never doubles the slash for a normal POSIX vault (#283)', () => {
    expect(generateObsidianUri('/Users/test/vault', 'note.md')).not.toContain('////');
  });

  it('handles paths with a leading slash', () => {
    expect(generateObsidianUri('/Users/test/vault', '/folder/note.md')).toBe(open('/Users/test/vault/folder/note'));
  });

  it('removes only a trailing .md extension', () => {
    expect(generateObsidianUri('/Users/test/vault', 'note.md')).toBe(open('/Users/test/vault/note'));
    expect(generateObsidianUri('/Users/test/vault', 'note.md.bak.md')).toBe(open('/Users/test/vault/note.md.bak'));
  });

  it('encodes spaces and special characters', () => {
    expect(generateObsidianUri('/Users/test/vault', 'my folder/a note & more #1.md')).toBe(open('/Users/test/vault/my folder/a note & more #1'));
  });

  it('handles nested directories', () => {
    expect(generateObsidianUri('/Users/test/vault', 'a/b/c/note.md')).toBe(open('/Users/test/vault/a/b/c/note'));
  });

  it('handles a vault at the filesystem root', () => {
    expect(generateObsidianUri('/', 'notes/a.md')).toBe(open('/notes/a'));
  });

  it('handles a vault path with a trailing separator', () => {
    expect(generateObsidianUri('/Users/test/vault/', 'note.md')).toBe(open('/Users/test/vault/note'));
  });

  it('uses forward slashes for Windows vault paths', () => {
    expect(generateObsidianUri('C:\\vault', 'notes\\a.md')).toBe(open('C:/vault/notes/a'));
    expect(generateObsidianUri('Z:\\', 'notes/a.md')).toBe(open('Z:/notes/a'));
  });
});
