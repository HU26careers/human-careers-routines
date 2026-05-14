// New Era Career Accelerator — 12-week curriculum.
// Pulled from the "2026 NEW ERA Planner" Google Doc (Weekly themes tab).
// `sprint` is the sprint number for sprint weeks, or null otherwise.

export const CURRICULUM = {
  1: {
    theme: "Opening & Foundations",
    description:
      "Welcome to Week 1! This is the week to meet everyone, warm up our community and create a strong foundation for the journey ahead.",
    sprint: null,
  },
  2: {
    theme: "Explore Your Story / Know Yourself Deeper",
    description:
      "This week we turn the mirror inward. Through guided reflection and exercises, you'll explore your personal story, strengths, and patterns so you can understand what has shaped your career choices — and what wants to emerge next. Clarity starts from self-awareness.",
    sprint: null,
  },
  3: {
    theme: "Uncover Your Vision & Desires",
    description:
      "Now that you know yourself better, it's time to dream bigger. In this module, you'll reconnect with your deeper desires and define what a fulfilling career and life look like for you. We'll transform \"shoulds\" into inspired visions that pull you forward.",
    sprint: null,
  },
  4: {
    theme: "Define Your Personal Compass",
    description:
      "Your compass is your internal GPS — your values, priorities, and non-negotiables. This week you'll define what truly matters to you so that every future decision aligns with your authentic direction. This becomes the foundation for confident choices ahead.",
    sprint: null,
  },
  5: {
    theme: "Conscious Goals & Confident Mindset",
    description:
      "We shift from clarity to confidence. This week you'll transform your insights into intentional goals and learn mindset tools to overcome fear and self-doubt. You'll leave with a renewed sense of inner power and direction to take courageous action.",
    sprint: null,
  },
  6: {
    theme: "Emotional Mastery & Confidence Embodiment",
    description:
      "Confidence is not just mindset — it's embodied. This week you'll explore tools from emotional mastery and somatics to regulate your energy, handle challenges gracefully, and lead with presence. Learn to anchor your confidence from the inside out.",
    sprint: null,
  },
  7: {
    theme: "Strategy Setup & Sprint Kick-Off",
    description:
      "Welcome to the Strategy pillar! You'll design your 4-week action sprint, connecting long-term vision with daily habits. Learn how to plan strategically, track progress, and set yourself up for consistent results with focus and momentum.",
    sprint: null,
  },
  8: {
    theme: "Personal Brand & Positioning",
    description:
      "This is going to be a practical week — where we start from your questions, your objectives and your ideas to create an aligned personal brand. If you are looking to grow as a leader or a new job, we will start from your career target, the image you want to create of you. If you are a business owner we will start from understanding your audience and how you want to serve them to shape your message and personal brand. Get ready to shift and act!",
    sprint: 1,
  },
  9: {
    theme: "Exponential Networking, Pitching & Interviewing",
    description:
      "Visibility is the bridge between vision and opportunity. This week you'll learn how to position yourself authentically, expand your network, and communicate your value with confidence. You'll craft a networking plan that feels natural and aligned.",
    sprint: 2,
  },
  10: {
    theme: "Identity Evolution",
    description:
      "As you take action during the Sprint you have probably noticed blocks, resistances or something that is holding you back. The focus of this week is to use all this material to shift your identity to a more empowered and free version of you.",
    sprint: 3,
  },
  11: {
    theme: "Mastermind & Peer Support",
    description:
      "Together we rise. This interactive session is dedicated to shared brainstorming, feedback, and support. You'll gain fresh insights from peers, celebrate wins, and troubleshoot challenges with collective intelligence — one of the biggest accelerators of growth.",
    sprint: 4,
  },
  12: {
    theme: "Closing & Celebration",
    description:
      "You've completed the full cycle! This week we celebrate your progress, harvest lessons, and translate your clarity into a strategic plan for the next 3 months. You'll leave with renewed confidence, direction, and excitement for the rest of your year.",
    sprint: null,
  },
};

// Pulls a week number out of a Fathom call title like "Week 9 | New Era".
// Returns null if it can't find one.
export function extractWeekNumber(title) {
  if (!title) return null;
  const match = title.match(/week\s*(\d{1,2})/i);
  if (!match) return null;
  const n = parseInt(match[1], 10);
  return n >= 1 && n <= 12 ? n : null;
}

export function getWeek(weekNumber) {
  return CURRICULUM[weekNumber] || null;
}

// A curated set of motivational/funny GIFs for the broadcast email.
// Picks one based on the week so the same week always uses the same GIF
// (deterministic), but each week feels different.
const GIFS = [
  "https://media.giphy.com/media/3oz8xRF4HUKr3oRsYE/giphy.gif", // celebration
  "https://media.giphy.com/media/l0HlOBZcl7sbV6LnO/giphy.gif",   // dancing
  "https://media.giphy.com/media/26u4nJPf0JtQPdStq/giphy.gif",   // high five
  "https://media.giphy.com/media/3o7TKsQ8gqVrxZZkUE/giphy.gif",  // applause
  "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif",   // thumbs up
  "https://media.giphy.com/media/3o7abAHdYvZdBNnGZq/giphy.gif",  // mic drop
  "https://media.giphy.com/media/l0MYAs5E2oNJNn0Ny/giphy.gif",   // power up
  "https://media.giphy.com/media/l3q2K5jinAlChoCLS/giphy.gif",   // sparkles
  "https://media.giphy.com/media/26FPq3AKVKZgnzPe0/giphy.gif",   // yes
  "https://media.giphy.com/media/3oz8xLd9DJq2l2VFtu/giphy.gif",  // confetti
  "https://media.giphy.com/media/l0HlPjezGY5Mlk5W0/giphy.gif",   // wow
  "https://media.giphy.com/media/3o7bu3XilJ5BOiSGic/giphy.gif",  // let's go
];

export function pickGif(weekNumber) {
  const idx = ((weekNumber || 0) % GIFS.length + GIFS.length) % GIFS.length;
  return GIFS[idx];
}
