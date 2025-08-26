// BlogTitles.jsx
import { Hash, Sparkles } from "lucide-react";
import React, { useState, useEffect } from "react";
import axios from "axios";
import toast from "react-hot-toast";
import Markdown from "react-markdown";
import { useAuth } from "@clerk/clerk-react";

axios.defaults.baseURL = import.meta.env.VITE_BASE_URL;

// --- Ensure the two section labels are always real markdown headings ---
const normalizeHeadings = (md) => {
  if (!md) return md;

  // Convert any line that equals "Beginner-Friendly:" (case-insensitive, with or without ###/**)
  // into a proper H3 heading. Same for "Intermediate/Advanced:".
  // We only touch lines that are JUST the section label.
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

  // If the model placed a bullet immediately after the heading on the same line,
  // force a newline before the first bullet.
  out = out.replace(/(### (?:Beginner-Friendly|Intermediate\/Advanced):)\s*-/g, "$1\n-");

  return out;
};

const BlogTitles = () => {
  const blogCategories = [
    "General",
    "Technology",
    "Business",
    "Health",
    "Lifestyle",
    "Education",
    "Travel",
    "Food",
  ];

  const [selectedCategory, setSelectedCategory] = useState("General");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [content, setContent] = useState("");
  const { getToken } = useAuth();

  const onSubmitHandler = async (e) => {
    e.preventDefault();
    if (!input.trim()) return toast.error("Please enter a keyword/topic.");

    try {
      setLoading(true);

      const payload = {
        keyword: input.trim(),
        category: selectedCategory,
      };

      const { data } = await axios.post(
        "/api/ai/generate-blog-title",
        payload,
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );

      if (data.success) {
        // <- force the two labels to be markdown headings so they render bold
        const fixed = normalizeHeadings(data.content);
        setContent(fixed);
      } else {
        toast.error(data.message || "Failed to generate titles.");
      }
    } catch (error) {
      console.error(error);
      toast.error(error?.response?.data?.message || error.message || "Server error");
    } finally {
      setLoading(false);
    }
  };

  // Fallback: if "Intermediate/Advanced" section is completely missing, add a placeholder heading.
  useEffect(() => {
    if (!content) return;

    const hasIntermediate =
      /(^|\n)\s*###\s*Intermediate\/Advanced\s*:/i.test(content) ||
      /(^|\n)\s*Intermediate\s*\/\s*Advanced\s*:/i.test(content);

    const placeholderMarker = "(No results generated. Try again or refine the keyword.)";

    if (!hasIntermediate && !content.includes(placeholderMarker)) {
      const appended = normalizeHeadings(
        `${content}\n\n### Intermediate/Advanced:\n- ${placeholderMarker}`
      );
      setContent(appended);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  return (
    <div className="h-full overflow-y-scroll p-6 flex items-start flex-wrap gap-4 text-slate-700">
      {/* left col */}
      <form
        onSubmit={onSubmitHandler}
        className="w-full max-w-lg p-4 bg-white rounded-lg border border-gray-200"
      >
        <div className="flex items-center gap-3">
          <Sparkles className="w-6 text-[#8E37Eb]" />
          <h1 className="text-xl font-semibold">AI Title Generator</h1>
        </div>
        <p className="mt-6 text-sm font-medium">Keyword</p>

        <input
          onChange={(e) => setInput(e.target.value)}
          value={input}
          type="text"
          className="w-full p-2 px-3 mt-2 outline-none text-sm rounded-md border border-gray-300"
          placeholder="The Future of artificial intelligence is..."
          required
        />
        <p className="mt-4 text-sm font-medium">Category</p>
        <div className="mt-3 flex gap-3 flex-wrap sm:max-w-9/11">
          {blogCategories.map((item) => (
            <span
              onClick={() => setSelectedCategory(item)}
              className={`text-xs px-4 py-1 border rounded-full cursor-pointer ${
                selectedCategory === item
                  ? "bg-purple-50 text-purple-700"
                  : "text-gray-500 border-gray-300"
              }`}
              key={item}
            >
              {item}
            </span>
          ))}
        </div>
        <br />
        <button
          disabled={loading}
          className="w-full flex justify-center items-center gap-2 bg-gradient-to-r from-[#C341F6] to-[#8E57EB] text-white px-4 py-2 mt-6 text-sm rounded-lg cursor-pointer"
        >
          {loading ? (
            <span className="w-4 h-4 my-1 rounded-full border-2 border-t-transparent animate-spin"></span>
          ) : (
            <Hash className="w-5" />
          )}
          Generate title
        </button>
      </form>

      {/* right col */}
      <div className="w-full max-w-lg p-4 bg-white rounded-lg flex flex-col border border-gray-200 min-h-96">
        <div className="flex items-center gap-3">
          <Hash className="w-5 h-5 text-[#8E37EB]" />
          <h1 className="text-xl font-semibold">Generated title</h1>
        </div>

        {!content ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-sm flex flex-col items-center gap-5 text-gray-400">
              <Hash className="w-9 h-9" />
              <p>Enter a topic and click "Generate title" to get started.</p>
            </div>
          </div>
        ) : (
          <div className="mt-3 h-full overflow-y-scroll text-sm text-slate-600">
            <div className="reset-tw">
              {/* Make sure headings show bold even if a global CSS reset removes it */}
              <Markdown
                components={{
                  h3: ({ node, ...props }) => (
                    <h3 className="font-semibold" {...props} />
                  ),
                }}
              >
                {content}
              </Markdown>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default BlogTitles;
