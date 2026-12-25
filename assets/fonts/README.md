# Icon font

`airlipa-fa7.ttf` is a **subset** of Font Awesome Free 7.3.1 (`fa-solid-900`), holding only the
23 glyphs this app renders. The full face is ~327 KB; the subset is ~5 KB.

The names and codepoints live in `ICON_GLYPHS` in `App.tsx` — that table is the single source of
truth, and the font is generated from it, never the other way round.

## Regenerating

```
python3 scripts/make-icon-font.py /path/to/fa-solid-900.ttf
```

The script reads the codepoints out of `App.tsx`, subsets the face, renames it to `AirlipaFA7`, and
writes both copies the platforms need:

| path | who reads it | how |
| --- | --- | --- |
| `assets/fonts/airlipa-fa7.ttf` | iOS | Xcode copies it into the bundle (file reference + `PBXResourcesBuildPhase` entry in `ios/AirLipa.xcodeproj/project.pbxproj`), and `UIAppFonts` in `ios/AirLipa/Info.plist` registers it with CoreText |
| `android/app/src/main/assets/fonts/airlipa-fa7.ttf` | Android | React Native resolves `fontFamily` as `assets/fonts/<name>.ttf`, so the family name on this side is the file name |

JS asks for `'AirlipaFA7'` on iOS and `'airlipa-fa7'` on Android (`ICON_FONT` in `App.tsx`).

Font Awesome's npm package ships **`.woff2` only**, which neither platform can load, so the source
`.ttf` is converted first:

```
npm pack @fortawesome/fontawesome-free@7.3.1
tar -xzf fontawesome-free-7.3.1.tgz
python3 -c "from fontTools.ttLib import TTFont; TTFont('package/webfonts/fa-solid-900.woff2').save('/tmp/fa-solid-900.ttf')"
python3 scripts/make-icon-font.py /tmp/fa-solid-900.ttf
```

Needs `fonttools` and `brotli` (`python3 -m pip install fonttools brotli`).

## Why vendored rather than a package

`react-native-vector-icons` drags in a dependency and copies of every font; `@fortawesome/react-native-fontawesome`
needs `react-native-svg`, a native module. Neither fits this pilot, which adds no native modules. A
font file in the bundle is data, and the only build-time requirement is a fresh install rather than
a reload — Metro caching will not pick up a new font on its own:

```
npm start -- --reset-cache
```

`__tests__/App.test.tsx` guards all of this: it parses the shipped font's `cmap` and fails if any
codepoint in `ICON_GLYPHS` is missing, if the Android copy differs from the master, or if the iOS
bundle wiring was dropped.

## License

Font Awesome Free icon designs are **CC BY 4.0** (attribution required) and the font software is
**SIL OFL 1.1**. `FONT-AWESOME-LICENSE.txt` is the licence copied verbatim from the package; the
attribution is carried in the app itself, in Account → terms → Attribution.
