# Safari keeps the temporary file of every `createWritable()` (OPFS)

**[Test page](https://lostbeard.github.io/safari-opfs-leftover-files/)** for [WebKit bug 337393](https://bugs.webkit.org/show_bug.cgi?id=337393). It only does the writing: a page cannot see the leftover files, so look at the disk before and after.
**Each run with `createWritable()` can cost you the size of the file, and nothing on the page gives it back.**

```js
const root = await navigator.storage.getDirectory()
const handle = await root.getFileHandle('test', { create: true })
const stream = await handle.createWritable()
await stream.write(new Uint8Array(200_000_000))
await stream.close()               // Safari: 200 MB in the file, and 200 MB in a temporary file that stays
await root.removeEntry('test')     // the file is gone, the temporary file is not
```

## What stays on the disk

Safari 27.2 on macOS 15.8.3, driven by `safaridriver` on a GitHub runner, 200 MB a write. Measured on 2026-12-24. The steps follow each other in one run:

| After | Leftover files | Their size |
|---|---|---|
| a sync access handle in a worker | 0 | 0 |
| that file removed | 0 | 0 |
| **`createWritable()`, closed** | **1** | **200 MB** |
| that file removed | 1 | 200 MB |
| **`createWritable()` again, closed** | **2** | **400 MB** |
| that file removed | 2 | 400 MB |
| `createWritable()`, aborted | 2 | 400 MB |
| Safari ended, and started again | 2 | 400 MB |

Two runs gave the same numbers of files and bytes ([first](results/mac-51596170270.md), [second](results/mac-51599445748.md)). The free space on the disk goes down with them: right after the first `close()` 408 MB were gone in one run and 471 MB in the other,
for a file of 200 MB. Other programs on the runner write too, so the free space is less exact than the files.

The files are here:

```
/private/var/folders/.../T/com.apple.WebKit.Networking+com.apple.Safari/FileSystemWritableStream??????
```

- `close()` leaves the file, `abort()` does not.
- Writing with `createSyncAccessHandle()` in a worker leaves nothing.
- Two changes for WebKit are open as of 2026-12-24: [81100](https://github.com/WebKit/WebKit/pull/81100) (remove the file at `close()`) and [81101](https://github.com/WebKit/WebKit/pull/81101) (remove what earlier processes left).
- Not measured: whether macOS clears that folder later by itself, for example when the Mac restarts, and other versions of Safari.

## Writing without it

A worker can write through a sync access handle to a file with another name, and rename it when it is whole. The file under the real name is then never half written, which is what `createWritable()` is used for:

```js
// in a worker. Safari does not send a file handle to a worker, so it opens the file by its name
const root = await navigator.storage.getDirectory()
const unfinished = await root.getFileHandle('test.writing', { create: true })
const file = await unfinished.createSyncAccessHandle()
file.truncate(0)
file.write(bytes, { at: 0 })
file.flush()
file.close()
await unfinished.move(root, 'test')     // Safari knows move(directory, name), not move(name)
```

Speed of both ways, 128 MiB in pieces of 1 MiB, five runs each in turn on one virtual Mac (M1); median, and least to most, for writing and closing together. The SHA-256 of the file was right in all 30 runs ([output](results/speed-51598247317.md)):

| Browser | Sync access handle in a worker | `createWritable()` |
|---|---|---|
| Safari 27.2 | 246 ms (212 to 345) | 171 ms (72 to 273) |
| Chrome 159 | 250 ms (133 to 525) | 708 ms (555 to 1091) |
| Firefox 162 | 333 ms (135 to 421) | 126 ms (93 to 790) |

## Measure it yourself

On a Mac, with Remote Automation switched on in Safari's developer settings (or `sudo safaridriver --enable`). **It closes Safari with all its windows**, and asks for your password because it looks into that folder with `sudo`:

```
node measure.mjs https://lostbeard.github.io/safari-opfs-leftover-files/ 200
```

By hand: run the test page, and look with

```
sudo find /private/var/folders -name "FileSystemWritableStream*" -exec ls -la {} +
```

The workflows of this repository do the same on GitHub's Macs: [measure.yml](.github/workflows/measure.yml), [speed.yml](.github/workflows/speed.yml).

A related fault of the same function: [Safari writes the whole buffer under a view](https://github.com/LostBeard/safari-opfs-view-write).
