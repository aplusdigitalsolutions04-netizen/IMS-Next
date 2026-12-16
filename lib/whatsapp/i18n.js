// Languages the bot answers in: en (default), hl (Hinglish = Hindi in English letters), hi (Hindi, Devanagari script).
// The reply follows the language of the customer's last message; the first reply of a chat is English.

const HINGLISH_WORDS = new Set((
  "mera meri mere mujhe mujhko hum humara humari aap aapka aapki aapko tum tumhara kya kyu kyun kaise kaisa kahan kaha kha kab kitna kitne kitni kidhar " +
  "hai hain hoga hogi hua hui tha thi nahi nhi mat karo kro karna krna karein karen kijiye kijiye bhejo bhej bhejiye batao bataiye bata chahiye chaiye chahie dijiye dena milega mila mili aaya aayi aayega abhi jaldi " +
  "ka ki ke ko mein pe aur lekin bhi toh wala wali bhai bhaiya ji haan theek thik accha achha shukriya dhanyawad paisa paise kitna sab kuch koi isko usko yeh woh ye wo kal aaj"
).split(" "));

// Returns "en" | "hl" | "hi", or null when the message has no language of its own (a number, an order id, "ok") so the chat's last language is kept.
export function detectLang(text) {
  const s = String(text || "");
  if (/[ऀ-ॿ]/.test(s)) return "hi";
  // order ids / numbers / codes (anything with a digit) say nothing about the language
  const words = s.toLowerCase().split(/\s+/).filter((w) => !/\d/.test(w)).join(" ").replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  if (words.some((w) => HINGLISH_WORDS.has(w))) return "hl";
  if (words.length === 1 && /^(hi+|hello|hey|hlo|helo|menu|help|ok|okay|thanks|thank|thx)$/.test(words[0])) return null;
  return "en";
}

export const MENU_LABELS = {
  en: { 1: "My order status", 2: "Tracking / when will it arrive", 3: "Warranty details", 4: "Payment / invoice status", 5: "Return / replacement", 6: "Installation status", 7: "Contact / address / timings", 8: "Talk to customer care" },
  hl: { 1: "Mera order status", 2: "Tracking / delivery kab hogi", 3: "Warranty details", 4: "Payment / invoice status", 5: "Return / replacement", 6: "Installation status", 7: "Contact / address / timings", 8: "Customer care se baat karni hai" },
  hi: { 1: "मेरे ऑर्डर की स्थिति", 2: "ट्रैकिंग / डिलीवरी कब होगी", 3: "वारंटी की जानकारी", 4: "पेमेंट / इनवॉइस स्थिति", 5: "रिटर्न / रिप्लेसमेंट", 6: "इंस्टॉलेशन की स्थिति", 7: "संपर्क / पता / समय", 8: "कस्टमर केयर से बात करनी है" },
};

export const T = {
  en: {
    greet: "👋 *Hello! This is Jazz from {{Company}}.*",
    pick: "What would you like to know? Send a number:",
    menuFoot: "Or just send your *Order ID*, or type your question.",
    unknown: "🤔 Sorry, I didn't understand that.\nPlease choose an option below or send your *Order ID*:",
    noOrderPhone: "🔎 I couldn't find any order for this mobile number.\n\nPlease send your *Order ID* and I'll look it up.",
    idMiss: (id) => `❓ No order found for *${id}*. Please check the Order ID (it's on your invoice / confirmation message) and send it again.\n\nTo talk to customer care, send *8*.`,
    listHead: (n) => `I found ${n} orders on your number:`,
    listFoot: "Which order do you want details for? Send its *Order ID*.",
    more: "Type *menu* for more options.",
    mediaAck: "📎 Thanks, we've received your photo/file. Our team will look at it and reply here shortly. For the menu, type *menu*.",
    order: "Order", date: "Date", status: "Status", courier: "Courier", trackingId: "Tracking ID", deliveryStatus: "Delivery status", dispatchedOn: "Dispatched on", deliveredOn: "Delivered on", track: "Track", trackSite: "Track on the courier website",
    noTrack: "🚚 Courier / tracking details aren't updated yet. You'll see them here as soon as the order is dispatched.",
    trackingH: "🚚 *Tracking*",
    warrantyH: "🛡️ *Warranty*", warrantyWord: "warranty", noWarranty: "details not found", warrantyStart: "Warranty start", warrantyCert: "For the warranty certificate, send *8*.",
    paymentH: "💳 *Payment / Invoice*", invoiceNo: "Invoice no.", invoiceDate: "Invoice date", orderValue: "Order value", received: "Received", lastPayment: "Last payment", pending: "Pending", paidFull: "✅ Payment received in full.",
    installH: "🔧 *Installation*", installNotReq: "🔧 Installation is not required for this order.", installNone: "🔧 Installation hasn't been scheduled yet. We'll let you know here once it is.",
    scheduled: "Scheduled", doneOn: "Done on", technician: "Technician", techContact: "Technician contact",
    previewIntro: (name) => `Hello${name ? ` ${name}` : ""}! Here's the update on your order:`,
  },
  hl: {
    greet: "👋 *Namaste! Main Jazz bol raha hoon, {{Company}} se.*",
    pick: "Kya jaanna chahte hain? Number bhejein:",
    menuFoot: "Ya seedha apna *Order ID* bhej dein, ya apna sawal likhein.",
    unknown: "🤔 Mujhe aapka sawal samajh nahi aaya.\nNeeche ke options mein se chunein ya apna *Order ID* bhejein:",
    noOrderPhone: "🔎 Is mobile number se koi order nahi mila.\n\nKripya apna *Order ID* bhejein, hum us se aapka order dhundh lenge.",
    idMiss: (id) => `❓ *${id}* ID se koi order nahi mila. Kripya Order ID dobara check karke bhejein (invoice / confirmation message mein hoti hai).\n\nCustomer care se baat ke liye *8* bhejein.`,
    listHead: (n) => `Aapke number par ${n} orders mile:`,
    listFoot: "Kis order ki jankari chahiye? Uska *Order ID* bhejein.",
    more: "Aur jankari ke liye *menu* likhein.",
    mediaAck: "📎 Dhanyawad, aapki photo/file mil gayi. Humari team dekhkar yahin jaldi reply karegi. Menu ke liye *menu* likhein.",
    order: "Order", date: "Date", status: "Status", courier: "Courier", trackingId: "Tracking ID", deliveryStatus: "Delivery status", dispatchedOn: "Dispatch hua", deliveredOn: "Deliver hua", track: "Track", trackSite: "Courier website par track karein",
    noTrack: "🚚 Abhi courier / tracking ki details update nahi hui hain. Dispatch hote hi yahan mil jayengi.",
    trackingH: "🚚 *Tracking*",
    warrantyH: "🛡️ *Warranty*", warrantyWord: "warranty", noWarranty: "details nahi mili", warrantyStart: "Warranty start", warrantyCert: "Warranty certificate chahiye to *8* bhejein.",
    paymentH: "💳 *Payment / Invoice*", invoiceNo: "Invoice no.", invoiceDate: "Invoice date", orderValue: "Order value", received: "Mila", lastPayment: "Last payment", pending: "Baaki", paidFull: "✅ Poora payment mil gaya hai.",
    installH: "🔧 *Installation*", installNotReq: "🔧 Is order mein installation required nahi hai.", installNone: "🔧 Installation abhi schedule nahi hui hai. Schedule hote hi aapko yahin batayenge.",
    scheduled: "Schedule", doneOn: "Hui", technician: "Technician", techContact: "Technician contact",
    previewIntro: (name) => `Namaste${name ? ` ${name}` : ""}! Aapke order ki update:`,
  },
  hi: {
    greet: "👋 *नमस्ते! मैं Jazz बोल रहा हूँ, {{Company}} से।*",
    pick: "आप क्या जानना चाहते हैं? नंबर भेजें:",
    menuFoot: "या सीधे अपना *ऑर्डर ID* भेजें, या अपना सवाल लिखें।",
    unknown: "🤔 मुझे आपका सवाल समझ नहीं आया।\nनीचे दिए विकल्पों में से चुनें या अपना *ऑर्डर ID* भेजें:",
    noOrderPhone: "🔎 इस मोबाइल नंबर से कोई ऑर्डर नहीं मिला।\n\nकृपया अपना *ऑर्डर ID* भेजें, हम उससे आपका ऑर्डर ढूँढ लेंगे।",
    idMiss: (id) => `❓ *${id}* ID से कोई ऑर्डर नहीं मिला। कृपया ऑर्डर ID दोबारा जाँचकर भेजें (यह इनवॉइस / कन्फर्मेशन मैसेज में होती है)।\n\nकस्टमर केयर से बात करने के लिए *8* भेजें।`,
    listHead: (n) => `आपके नंबर पर ${n} ऑर्डर मिले:`,
    listFoot: "किस ऑर्डर की जानकारी चाहिए? उसका *ऑर्डर ID* भेजें।",
    more: "और जानकारी के लिए *menu* लिखें।",
    mediaAck: "📎 धन्यवाद, आपकी फोटो/फाइल मिल गई। हमारी टीम देखकर यहीं जल्द जवाब देगी। मेन्यू के लिए *menu* लिखें।",
    order: "ऑर्डर", date: "तारीख", status: "स्थिति", courier: "कूरियर", trackingId: "ट्रैकिंग ID", deliveryStatus: "डिलीवरी स्थिति", dispatchedOn: "भेजा गया", deliveredOn: "डिलीवर हुआ", track: "ट्रैक करें", trackSite: "कूरियर वेबसाइट पर ट्रैक करें",
    noTrack: "🚚 कूरियर / ट्रैकिंग की जानकारी अभी अपडेट नहीं हुई है। ऑर्डर भेजते ही यहीं मिल जाएगी।",
    trackingH: "🚚 *ट्रैकिंग*",
    warrantyH: "🛡️ *वारंटी*", warrantyWord: "वारंटी", noWarranty: "जानकारी नहीं मिली", warrantyStart: "वारंटी शुरू", warrantyCert: "वारंटी सर्टिफिकेट चाहिए तो *8* भेजें।",
    paymentH: "💳 *पेमेंट / इनवॉइस*", invoiceNo: "इनवॉइस नं.", invoiceDate: "इनवॉइस तारीख", orderValue: "ऑर्डर मूल्य", received: "प्राप्त", lastPayment: "आखिरी पेमेंट", pending: "बाकी", paidFull: "✅ पूरा पेमेंट मिल गया है।",
    installH: "🔧 *इंस्टॉलेशन*", installNotReq: "🔧 इस ऑर्डर में इंस्टॉलेशन ज़रूरी नहीं है।", installNone: "🔧 इंस्टॉलेशन अभी शेड्यूल नहीं हुई है। शेड्यूल होते ही यहीं बताएँगे।",
    scheduled: "निर्धारित", doneOn: "पूर्ण", technician: "टेक्नीशियन", techContact: "टेक्नीशियन संपर्क",
    previewIntro: (name) => `नमस्ते${name ? ` ${name}` : ""}! आपके ऑर्डर की अपडेट:`,
  },
};
