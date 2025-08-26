// aiController.js
import OpenAI from "openai";
import sql from "../configs/db.js";
import { clerkClient } from "@clerk/express";
import axios from "axios";
import { v2 as cloudinary } from "cloudinary";
import FormData from "form-data";
import fs from "fs";
import pdf from "pdf-parse/lib/pdf-parse.js";

const AI = new OpenAI({
  apiKey: process.env.GEMINI_API_KEY,
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
});

// --- same normalization used in the frontend so output is always bold-able ---
const normalizeHeadings = (md = "") => {
  try {
    let out = md;

    // Beginner-Friendly
    out = out.replace(
      /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*Beginner[-\s]*Friendly\s*:?\s*(?:\*\*)?\s*$/gim,
      "### Beginner-Friendly:"
    );

    // Intermediate/Advanced
    out = out.replace(
      /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*Intermediate\s*(?:\/|\\|\-|\s)*Advanced\s*:?\s*(?:\*\*)?\s*$/gim,
      "### Intermediate/Advanced:"
    );

    // Ensure newline before first bullet after the heading
    out = out.replace(/(### (?:Beginner-Friendly|Intermediate\/Advanced):)\s*-/g, "$1\n-");

    return out;
  } catch {
    return md;
  }
};

export const generateArticle = async (req, res) => {
  try {
    const { userId } = req.auth();
    const { prompt, length } = req.body;
    const plan = req.plan;
    const free_usage = req.free_usage;

    if (plan !== "premium" && free_usage >= 10) {
      return res.json({
        success: false,
        message: "Limit reached. Upgrade to continue.",
      });
    }

    const response = await AI.chat.completions.create({
      model: "gemini-2.0-flash",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.7,
      max_tokens: length,
    });

    const content = response.choices[0].message.content;

    await sql`INSERT INTO creations (user_id, prompt, content, type) VALUES (${userId}, ${prompt}, ${content}, 'article')`;

    if (plan !== "premium") {
      await clerkClient.users.updateUserMetadata(userId, {
        privateMetadata: { free_usage: free_usage + 1 },
      });
    }

    res.json({ success: true, content });
  } catch (error) {
    console.error(error.message);
    res.json({ success: false, message: error.message });
  }
};

export const generateBlogTitle = async (req, res) => {
  try {
    const { userId } = req.auth();
    const { prompt, keyword, category } = req.body; // accept either
    const plan = req.plan;
    const free_usage = req.free_usage;

    if (plan !== "premium" && free_usage >= 10) {
      return res.json({
        success: false,
        message: "Limit reached. Upgrade to continue.",
      });
    }

    // Normalize base prompt
    let basePrompt = "";
    if (keyword && category) {
      basePrompt = `Generate blog title ideas for the keyword "${keyword}" in the category "${category}".`;
    } else if (prompt) {
      basePrompt = prompt;
    } else {
      return res.json({ success: false, message: "No prompt or keyword/category provided." });
    }

    // Strong instruction forcing output format (markdown headings + bullets)
    let instruction = `
You are an expert content writer. Produce blog title ideas **only** (no extra commentary).
REQUIRED OUTPUT FORMAT:
- Use markdown headings and bullet lists.
- Provide these two headings exactly: "Beginner-Friendly:" and "Intermediate/Advanced:" (each heading on its own line).
- Under each heading, include AT LEAST 5 distinct bullet points (use "- " for each bullet). Each bullet should be a concise blog title (max ~8-12 words).
- Do NOT include any other sections, tables, or JSON. Keep the response clean.

Base topic: ${basePrompt}

Make sure BOTH headings are present in the response.
`;

    // We'll try up to 2 attempts if the model omits the required heading
    let content = "";
    let attempts = 2;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const response = await AI.chat.completions.create({
        model: "gemini-2.0-flash",
        messages: [{ role: "user", content: instruction }],
        temperature: 0.7,
        max_tokens: 400,
      });

      content = response.choices?.[0]?.message?.content || "";

      // Normalize headings so they render bold in the UI
      content = normalizeHeadings(content);

      // If content contains the required "Intermediate" heading, break
      if (/(^|\n)\s*###\s*Intermediate\/Advanced\s*:/i.test(content)) {
        break;
      }

      // If this was the first attempt and the heading missing, append a follow-up prompt and retry
      if (attempt === 0) {
        instruction += `

ATTENTION: Previous response missed the "Intermediate/Advanced" section. Please add it now with at least 5 bullet titles. Output ONLY the updated complete response in the required markdown format with markdown headings (###).`;
      }
    }

    // Final safety: if still missing the heading, append a placeholder so UI won't be empty.
    if (!/(^|\n)\s*###\s*Intermediate\/Advanced\s*:/i.test(content)) {
      content = `${content}\n\n### Intermediate/Advanced:\n- (No results generated. Try again or refine the keyword.)`;
      content = normalizeHeadings(content);
    }

    // Save to DB (store the final text sent to user)
    await sql`INSERT INTO creations (user_id, prompt, content, type) VALUES (${userId}, ${basePrompt}, ${content}, 'blog-title')`;

    if (plan !== "premium") {
      await clerkClient.users.updateUserMetadata(userId, {
        privateMetadata: { free_usage: free_usage + 1 },
      });
    }

    res.json({ success: true, content });
  } catch (error) {
    console.error("generateBlogTitle error:", error.message);
    res.json({ success: false, message: error.message });
  }
};

export const generateImage = async (req, res) => {
  try {
    const { userId } = req.auth();
    const { prompt, publish } = req.body;
    const plan = req.plan;

    if (plan !== "premium") {
      return res.json({
        success: false,
        message: "This feature is only available for premium subscriptions.",
      });
    }

    const formData = new FormData();
    formData.append("prompt", prompt);

    const { data } = await axios.post(
      "https://clipdrop-api.co/text-to-image/v1",
      formData,
      {
        headers: {
          ...formData.getHeaders(),
          "x-api-key": process.env.CLIPDROP_API_KEY,
        },
        responseType: "arraybuffer",
      }
    );

    const base64Image = `data:image/png;base64,${Buffer.from(data, "binary").toString("base64")}`;

    const { secure_url } = await cloudinary.uploader.upload(base64Image);

    await sql`INSERT INTO creations (user_id, prompt, content, type, publish) VALUES (${userId}, ${prompt}, ${secure_url}, 'image', ${publish ?? false})`;

    res.json({ success: true, content: secure_url });
  } catch (error) {
    console.error("Image generation error:", error.message);
    res.json({ success: false, message: error.message });
  }
};

export const removeImageBackground = async (req, res) => {
  try {
    const { userId } = req.auth();
    const imageFile = req.file;
    const plan = req.plan;

    if (plan !== "premium") {
      return res.json({
        success: false,
        message: "This feature is only available for premium subscriptions.",
      });
    }

    if (!imageFile) {
      return res.json({ success: false, message: "No image uploaded." });
    }

    const { secure_url } = await cloudinary.uploader.upload(imageFile.path, {
      transformation: [
        {
          effect: "background_removal",
          background_removal: "remove_the_background",
        },
      ],
    });

    await sql`INSERT INTO creations (user_id, prompt, content, type) VALUES (${userId}, 'Remove background from image', ${secure_url}, 'image')`;

    res.json({ success: true, content: secure_url });
  } catch (error) {
    console.error("Image generation error:", error.message);
    res.json({ success: false, message: error.message });
  }
};

export const removeImageObject = async (req, res) => {
  try {
    const { userId } = req.auth();
    const { object } = req.body;
    const imageFile = req.file;
    const plan = req.plan;

    if (plan !== "premium") {
      return res.json({
        success: false,
        message: "This feature is only available for premium subscriptions.",
      });
    }

    if (!imageFile) {
      return res.json({ success: false, message: "No image uploaded." });
    }

    const { public_id } = await cloudinary.uploader.upload(imageFile.path);

    const imageUrl = cloudinary.url(public_id, {
      transformation: [{ effect: `gen_remove:${object}` }],
      resource_type: "image",
    });

    await sql`INSERT INTO creations (user_id, prompt, content, type) VALUES (${userId}, ${`Removed ${object} from image`}, ${imageUrl}, 'image')`;

    res.json({ success: true, content: imageUrl });
  } catch (error) {
    console.error("Image generation error:", error.message);
    res.json({ success: false, message: error.message });
  }
};

export const resumeReview = async (req, res) => {
  try {
    const { userId } = req.auth();
    const resume = req.file;
    const plan = req.plan;

    if (plan !== "premium") {
      return res.json({
        success: false,
        message: "This feature is only available for premium subscriptions.",
      });
    }

    if (!resume) {
      return res.json({ success: false, message: "No resume uploaded." });
    }

    if (resume.size > 5 * 1024 * 1024) {
      return res.json({ success: false, message: "Resume file size exceeds allowed size (5MB)." });
    }

    const dataBuffer = fs.readFileSync(resume.path);
    const pdfData = await pdf(dataBuffer);

    const prompt = `Review the following resume and provide constructive feedback on its strengths, weaknesses, and areas for improvement. ResumeContent:\n\n${pdfData.text}`;

    const response = await AI.chat.completions.create({
      model: "gemini-2.0-flash",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.7,
      max_tokens: 1000,
    });

    const content = response.choices[0].message.content;

    await sql`INSERT INTO creations (user_id, prompt, content, type) VALUES (${userId}, 'Review the uploaded resume', ${content}, 'resume-review')`;

    res.json({ success: true, content });
  } catch (error) {
    console.error("Resume review error:", error.message);
    res.json({ success: false, message: error.message });
  }
};
