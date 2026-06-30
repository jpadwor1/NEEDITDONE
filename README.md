# NEEDITDONE

NEEDITDONE is now a real Node/Express app with:

- SQLite storage for job requests
- protected admin login
- file upload support for job photos
- optional email notifications
- optional Twilio SMS notifications
- basic rate limiting and spam-trap protection

## Files

- `server.js` - backend server and API
- `index.html` - landing page
- `request.html` - customer submission form
- `thank-you.html` - submission confirmation
- `admin.html` - protected admin page
- `app.js` - frontend app logic
- `styles.css` - shared styling
- `.env.example` - environment variables template

## Setup

1. Copy `.env.example` to `.env`
2. Set `ADMIN_PASSWORD` and `SESSION_SECRET`
3. Optionally fill in SMTP and Twilio values for notifications
4. Run `npm start`
5. Open `http://localhost:3000`

## Deployment Notes

- This app is suitable for deployment on a small Node host such as Render, Railway, Fly.io, or a VPS
- For production, use persistent disk storage for the SQLite `data/` folder and uploaded files in `uploads/`
- Set `NODE_ENV=production`
- Set a strong `ADMIN_PASSWORD`
- Set a strong `SESSION_SECRET`

## Remaining Nice-To-Haves

- multiple admin users
- password reset flow
- cloud file storage
- customer confirmation emails
- richer service management
