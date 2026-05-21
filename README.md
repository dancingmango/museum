# Museum Capture — Field Recording Tool

A Progressive Web App (PWA) for cataloguing museum objects in the field.

## Files

```
museum-capture/
  index.html      ← Main entry point
  app.js          ← Application logic
  db.js           ← IndexedDB storage layer
  style.css       ← Styles
  sw.js           ← Service worker (offline support)
  manifest.json   ← PWA manifest
```

## How to Deploy

### Option A: GitHub Pages (recommended, free)

1. Create a new GitHub repository (can be private)
2. Upload all files in this folder to the repository root
3. Go to Settings → Pages → Source: main branch / root
4. Your app will be live at `https://yourusername.github.io/repo-name`
5. Visit the URL once on your phone with signal — it will install itself for offline use

### Option B: Netlify (drag and drop)

1. Go to netlify.com and sign in
2. Drag the entire `museum-capture` folder onto the Netlify dashboard
3. You'll get a URL instantly (e.g. `https://random-name.netlify.app`)
4. Visit on your phone once with signal

### Option C: Any static web host

Upload all files to the same directory on any web host that serves static files over HTTPS.
HTTPS is required for the service worker (offline support) to work.

## First Use

1. Open the URL on your iPhone in Safari
2. Tap the Share button → "Add to Home Screen" → Add
3. Open from your home screen — it now runs as a standalone app
4. It will work offline from this point (app shell + JSZip are cached)

## Workflow

**In the museum:**
1. Open app → New Session
2. Set Gallery ID, description, photograph
3. For each display case:
   - Enter Case ID + description
   - Photograph the case
   - Set object count
   - For each object: photograph object → photograph label → classify (Male/Female/Agnostic) → optional notes
4. Arrange case order
5. Tap "Complete Session"

**Back at desk (same day):**
1. Open app (needs internet for first-time ZIP download if not cached)
2. Open the completed session
3. Go to Export tab → Download ZIP
4. Unzip — folder structure mirrors the gallery layout:

```
gallery_id/
  manifest.json
  gallery_photo.jpg
  001_case_id/
    case_overview.jpg
    male_objects/
      object_001/
        object_photo.jpg
        label_photo.jpg
    female_objects/
    agnostic_objects/
```

## Notes

- All data is saved automatically to IndexedDB after every action
- Photos are compressed to ~1400px / 80% JPEG quality before storage
- Export same day — Safari purges IndexedDB after 7 days of inactivity
- Sessions are listed on the home screen and can be deleted after export
