# Anagram extension

A Chrome extension that highlights text likely written by AI, on any page. The detector runs on your own PC, so what you read is never sent to a detection service.

It uses [Anagram](https://github.com/cal-data-audit/anagram), an open-source AI text detector. This is an unofficial project, not affiliated with Anagram's authors.

![An article with its AI-written paragraphs tinted red, and a panel saying how much looks like AI](docs/screenshot.png)

## What it does

- **Any page:** click the toolbar icon. AI-generated parts turn red and AI-assisted parts yellow as each one is checked. A panel shows the overall share and jumps between flagged parts.
- **Twitter/X:** posts of 50 words or more are checked and badged automatically.
- **GitHub:** scans the README or the open file. For code files it checks only comments and docstrings, because Anagram can't judge code.

> [!IMPORTANT]
> Results are estimates, not proof. Don't use them to accuse anyone. See [Accuracy](#accuracy).

## Install

You need Windows 10 or 11, Chrome, [Git](https://git-scm.com/downloads), [uv](https://docs.astral.sh/uv/getting-started/installation/), and about 3 GB of disk space.

1. Download the project and run the setup. It installs Anagram, downloads the model (about 1.5 GB), and registers the helper that lets the extension start the server.

   ```powershell
   git clone https://github.com/Arihant25/anagram-extension.git
   cd anagram-extension
   .\setup.cmd
   ```

2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder.
3. Reload any Twitter/X tabs you have open.

If you move the folder later, run `install-helper.cmd` again and re-add the extension.

## Use

Click the icon to scan a page. If the detector is off, this starts it in the background; the first start can take a minute or two. Click **×** on the panel to clear the highlights.

To stop the detector, right-click the icon and choose **Stop Anagram server**.

It uses about 2 GB of memory while checking text. After 5 idle minutes it unloads the model, which brings that down to about 0.6 GB.

## Privacy

- Text goes only to a server on your own PC (`127.0.0.1:8765`). It isn't saved or logged.
- Outside Twitter/X, the extension can read a page only after you click the icon.
- The server refuses requests from websites.
- The internet is needed only for setup.

## Accuracy

Anagram's authors [report](https://github.com/cal-data-audit/anagram/blob/main/docs/evaluation.md#interpret-the-metrics) that the model wrongly flagged 0.54% of human documents and caught 99.9% of AI ones in their own benchmark. That used a tuned cutoff; this extension uses the model's built-in labels, so its rates will differ. Real pages can be harder. In a small informal test of this setup, it missed:

- AI text imitating students, children or non-native writers
- human text reworded by AI
- a couple of AI sentences inside a long human text

Short passages and bullet lists are less reliable, and long pages give more chances for a false alarm. "No AI found" doesn't mean a person wrote it.

## Limits

- Passages need at least 50 words of English prose.
- Menus, code blocks, form fields, collapsed sections, embedded frames and PDFs are skipped.
- Chrome doesn't let extensions read its own pages or the Chrome Web Store.
- Setup is Windows only for now.

## Alternatives

Several other extensions also check text without a cloud service. This table is based on their own documentation in December 2026. I haven't tested them side by side, so it doesn't rank accuracy.

| | Detector | Needs | When it checks |
| --- | --- | --- | --- |
| **This extension** | Anagram 0.4B | Windows, local server, no GPU | On click; automatically on Twitter/X |
| [Authentic](https://github.com/mrgeorge/authentic) | Fine-tuned 2B model | A GPU with WebGPU support | Automatically on chosen sites |
| [Local AI Detector](https://chromewebstore.google.com/detail/local-ai-detector/ifagjkonepagbldojkifahoaeaofkfim) | Open models in the browser | A 35–400 MB download | Automatically on some sites; on click elsewhere |
| [AI Slop Detector](https://github.com/ICH88/ai-slop-detector) | A model you choose | Your own LLM server | Automatically on every page |
| [TruthLens](https://github.com/mrtomdev/truthlens) | Writing-pattern rules, no trained model | Nothing extra | See its README |

This one may suit you if you:

- don't have a suitable GPU
- want pages left alone until you click (except on Twitter/X)
- want AI-generated and AI-assisted passages marked separately
- want to check the comments in a code file on GitHub

Another may suit you better: Authentic and Local AI Detector install from the Chrome Web Store with no separate server, and Authentic also supports Firefox. Local AI Detector and TruthLens check images too. AI Slop Detector lets you swap the model.

## How it works

| Part | Role |
| --- | --- |
| `extension/` | Reads the page, shows highlights, badges and the panel |
| `server.py` | Runs the model and scores text on `127.0.0.1` |
| `launcher.py` | Starts the server when Chrome asks ([native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)); it can do nothing else |
| `setup.cmd` | Installs Anagram and the model next to these files |

To see the server's output, run `start-server.cmd`. It accepts `--idle-minutes N` (0 keeps the model loaded) and `--model PATH`. When the extension starts the server, errors go to `server.log`.

To uninstall, remove the extension from Chrome, run `install-helper.cmd --uninstall`, and delete the folder. Setup also saves a language model in `%USERPROFILE%\.cache\anagram`.

## Credits and license

The detector and model are by the [Anagram](https://github.com/cal-data-audit/anagram) authors. This repository includes neither; setup downloads them from the original sources, under their own terms.

The code here is under the [MIT license](LICENSE).
