const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const express = require("express");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const nodemailer = require("nodemailer");
require("dotenv").config();

const app = express();
const port = Number(process.env.PORT || 3000);
const appBaseUrl = process.env.APP_BASE_URL || `http://localhost:${port}`;
const adminPassword = process.env.ADMIN_PASSWORD || "";
const sessionSecret = process.env.SESSION_SECRET || "development-secret-change-me";

const dataDir = path.join(__dirname, "data");
const uploadsDir = path.join(__dirname, "uploads");
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });

const db = new Database(path.join(dataDir, "needitdone.db"));
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL,
    job_type TEXT NOT NULL,
    budget TEXT NOT NULL,
    preferred_date TEXT NOT NULL,
    service_area TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    quoted_amount REAL NOT NULL DEFAULT 0,
    paid_amount REAL NOT NULL DEFAULT 0,
    photo_path TEXT,
    photo_original_name TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, uploadsDir),
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname);
    callback(null, `${Date.now()}-${crypto.randomUUID()}${extension}`);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024
  },
  fileFilter: (_req, file, callback) => {
    if (file.mimetype.startsWith("image/")) {
      callback(null, true);
      return;
    }

    callback(new Error("Only image uploads are allowed."));
  }
});

const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later." }
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many login attempts. Please try again later." }
});

app.disable("x-powered-by");
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use("/uploads", express.static(uploadsDir));
app.use(express.static(__dirname));

function createSessionToken() {
  const payload = JSON.stringify({
    admin: true,
    issuedAt: Date.now()
  });
  const encoded = Buffer.from(payload).toString("base64url");
  const signature = crypto.createHmac("sha256", sessionSecret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function verifySessionToken(token) {
  if (!token || !token.includes(".")) {
    return false;
  }

  const [encoded, signature] = token.split(".");
  const expected = crypto.createHmac("sha256", sessionSecret).update(encoded).digest("base64url");
  if (signature !== expected) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    return payload.admin === true;
  } catch {
    return false;
  }
}

function requireAdmin(req, res, next) {
  const token = req.cookies.needitdone_admin;
  if (!verifySessionToken(token)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  next();
}

function parseMoney(value) {
  const normalized = String(value || "").replace(/[^0-9.]/g, "");
  const amount = Number.parseFloat(normalized);
  return Number.isFinite(amount) ? amount : 0;
}

function mapJob(row) {
  return {
    id: row.id,
    customerName: row.customer_name,
    phone: row.phone,
    email: row.email,
    jobType: row.job_type,
    budget: row.budget,
    preferredDate: row.preferred_date,
    serviceArea: row.service_area,
    description: row.description,
    status: row.status,
    quotedAmount: row.quoted_amount,
    paidAmount: row.paid_amount,
    photoUrl: row.photo_path ? `/uploads/${path.basename(row.photo_path)}` : "",
    photoOriginalName: row.photo_original_name || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

const insertJob = db.prepare(`
  INSERT INTO jobs (
    id, customer_name, phone, email, job_type, budget, preferred_date, service_area,
    description, status, quoted_amount, paid_amount, photo_path, photo_original_name, created_at, updated_at
  ) VALUES (
    @id, @customer_name, @phone, @email, @job_type, @budget, @preferred_date, @service_area,
    @description, @status, @quoted_amount, @paid_amount, @photo_path, @photo_original_name, @created_at, @updated_at
  )
`);

const listJobs = db.prepare(`
  SELECT *
  FROM jobs
  ORDER BY datetime(created_at) DESC
`);

const getJob = db.prepare(`
  SELECT *
  FROM jobs
  WHERE id = ?
`);

const updateJob = db.prepare(`
  UPDATE jobs
  SET status = @status,
      quoted_amount = @quoted_amount,
      paid_amount = @paid_amount,
      updated_at = @updated_at
  WHERE id = @id
`);

const clearJobs = db.prepare(`DELETE FROM jobs`);

async function sendEmailNotification(job) {
  const host = process.env.SMTP_HOST;
  const portValue = process.env.SMTP_PORT;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const to = process.env.NOTIFY_EMAIL_TO;
  const from = process.env.NOTIFY_EMAIL_FROM || user;

  if (!host || !portValue || !user || !pass || !to || !from) {
    return false;
  }

  const transporter = nodemailer.createTransport({
    host,
    port: Number(portValue),
    secure: String(process.env.SMTP_SECURE || "false") === "true",
    auth: { user, pass }
  });

  await transporter.sendMail({
    from,
    to,
    subject: `NEEDITDONE: New ${job.jobType} request from ${job.customerName}`,
    text: [
      `Customer: ${job.customerName}`,
      `Phone: ${job.phone}`,
      `Email: ${job.email}`,
      `Job Type: ${job.jobType}`,
      `Budget: ${job.budget}`,
      `Preferred Date: ${job.preferredDate}`,
      `Service Area: ${job.serviceArea}`,
      `Description: ${job.description}`,
      `Photo: ${job.photoUrl ? `${appBaseUrl}${job.photoUrl}` : "No photo uploaded"}`
    ].join("\n")
  });

  return true;
}

async function sendSmsNotification(job) {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  const to = process.env.NOTIFY_SMS_TO;

  if (!accountSid || !authToken || !from || !to) {
    return false;
  }

  const body = new URLSearchParams({
    To: to,
    From: from,
    Body: `NEEDITDONE: ${job.customerName} requested ${job.jobType}. Budget ${job.budget}. ${job.phone}`
  });

  const encodedAuth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${encodedAuth}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  if (!response.ok) {
    throw new Error("Twilio SMS notification failed.");
  }

  return true;
}

async function sendNotifications(job) {
  const result = { emailSent: false, smsSent: false };

  try {
    result.emailSent = await sendEmailNotification(job);
  } catch (error) {
    console.error("Email notification failed:", error.message);
  }

  try {
    result.smsSent = await sendSmsNotification(job);
  } catch (error) {
    console.error("SMS notification failed:", error.message);
  }

  return result;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/admin/session", (req, res) => {
  res.json({ authenticated: verifySessionToken(req.cookies.needitdone_admin) });
});

app.post("/api/admin/login", loginLimiter, async (req, res) => {
  if (!adminPassword) {
    res.status(500).json({
      error: "ADMIN_PASSWORD is not configured. Add it to your .env file before using admin login."
    });
    return;
  }

  const password = String(req.body.password || "");
  const matches = await bcrypt.compare(password, await bcrypt.hash(adminPassword, 10));
  if (!matches) {
    res.status(401).json({ error: "Incorrect password." });
    return;
  }

  res.cookie("needitdone_admin", createSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 12
  });
  res.json({ ok: true });
});

app.post("/api/admin/logout", requireAdmin, (_req, res) => {
  res.clearCookie("needitdone_admin");
  res.json({ ok: true });
});

app.get("/api/admin/jobs", requireAdmin, (_req, res) => {
  const jobs = listJobs.all().map(mapJob);
  const stats = {
    newCount: jobs.filter((job) => job.status === "new").length,
    bookedCount: jobs.filter((job) => job.status === "booked").length,
    quotedTotal: jobs.reduce((sum, job) => sum + Number(job.quotedAmount || 0), 0),
    paidTotal: jobs.reduce((sum, job) => sum + Number(job.paidAmount || 0), 0)
  };
  res.json({ jobs, stats });
});

app.patch("/api/admin/jobs/:id", requireAdmin, (req, res) => {
  const current = getJob.get(req.params.id);
  if (!current) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  const nextStatus = ["new", "contacted", "booked", "done"].includes(req.body.status)
    ? req.body.status
    : current.status;
  const nextQuotedAmount = req.body.quotedAmount === undefined ? current.quoted_amount : parseMoney(req.body.quotedAmount);
  const nextPaidAmount = req.body.paidAmount === undefined ? current.paid_amount : parseMoney(req.body.paidAmount);

  updateJob.run({
    id: current.id,
    status: nextStatus,
    quoted_amount: nextQuotedAmount,
    paid_amount: nextPaidAmount,
    updated_at: new Date().toISOString()
  });

  res.json({ job: mapJob(getJob.get(req.params.id)) });
});

app.delete("/api/admin/jobs", requireAdmin, (_req, res) => {
  clearJobs.run();
  res.json({ ok: true });
});

app.post("/api/jobs", submitLimiter, upload.single("photo"), async (req, res) => {
  if (req.body.website) {
    res.status(400).json({ error: "Spam request blocked." });
    return;
  }

  const requiredFields = ["customerName", "phone", "email", "jobType", "budget", "preferredDate", "serviceArea", "description"];
  for (const field of requiredFields) {
    if (!String(req.body[field] || "").trim()) {
      res.status(400).json({ error: `Missing required field: ${field}` });
      return;
    }
  }

  const timestamp = new Date().toISOString();
  const record = {
    id: crypto.randomUUID(),
    customer_name: String(req.body.customerName).trim(),
    phone: String(req.body.phone).trim(),
    email: String(req.body.email).trim(),
    job_type: String(req.body.jobType).trim(),
    budget: String(req.body.budget).trim(),
    preferred_date: String(req.body.preferredDate).trim(),
    service_area: String(req.body.serviceArea).trim(),
    description: String(req.body.description).trim(),
    status: "new",
    quoted_amount: parseMoney(req.body.budget),
    paid_amount: 0,
    photo_path: req.file?.path || "",
    photo_original_name: req.file?.originalname || "",
    created_at: timestamp,
    updated_at: timestamp
  };

  insertJob.run(record);
  const savedJob = mapJob(getJob.get(record.id));
  const notifications = await sendNotifications(savedJob);
  res.status(201).json({ job: savedJob, notifications });
});

app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: error.message || "Something went wrong." });
});

app.listen(port, () => {
  console.log(`NEEDITDONE running at ${appBaseUrl}`);
});
