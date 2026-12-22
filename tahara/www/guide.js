/* Reference text, [English, Hebrew]. Kept apart from the code so a rav can review and correct it. */
const GUIDE = {
  groups: [
    ['rose', ['Treated as tamei', 'מוחזק כטמא'], ['Red and black', 'אדום ושחור'],
      [['Red, in every shade.', 'אדום, על כל גווניו.'], ['Black. The Shulchan Aruch counts it with red.', 'שחור. בשולחן ערוך הוא נמנה עם האדום.'], ['Pink is commonly treated as a shade of red.', 'ורוד נחשב בדרך כלל כגוון של אדום.']],
      ['Ask right away all the same. A known wound, a stain on a garment, its size, or where it was found can change the answer, and only a rav can weigh that.', 'גם כאן יש לשאול מיד. פצע ידוע, כתם על בגד, גודל הכתם או מקום המצאו עשויים לשנות את הדין, ורק רב יכול לשקול זאת.']],
    ['sun', ['Always a question', 'תמיד שאלת רב'], ['Brown, orange and anything in between', 'חום, כתום וכל מה שביניהם'],
      [['Orange, rust and any brown with a red tint.', 'כתום, צבע חלודה וכל חום הנוטה לאדום.'], ['Dark brown.', 'חום כהה.'], ['Gold, honey or mustard yellow.', 'צהוב זהוב, צבע דבש או חרדל.'], ['Gray.', 'אפור.'], ['Specks, threads and mixed colors.', 'נקודות, חוטים וצבעים מעורבים.'], ['A color that changed as it dried.', 'צבע שהשתנה כשהתייבש.'], ['Any color you find yourself debating.', 'כל צבע שמתעורר בו ספק.']],
      ['Do not decide these alone, in either direction. Many turn out to be fine.', 'אין להכריע לבד, לא לחומרא ולא לקולא. שאלות רבות מתבררות כטהורות.']],
    ['aqua', ['Generally accepted as tahor', 'מקובל בדרך כלל כטהור'], ['White, clear and pale', 'לבן, שקוף ובהיר'],
      [['White and clear.', 'לבן ושקוף.'], ['Green or blue with no other color in it.', 'ירוק או כחול בלי תערובת צבע אחר.'], ['Pale yellow with no red, gold or brown tint.', 'צהוב בהיר בלי נטייה לאדום, לזהוב או לחום.']],
      ['If part of the cloth looks different, or you are not sure the shade is really pale, it belongs in the group above.', 'אם חלק מהעד נראה אחרת, או שיש ספק אם הגוון באמת בהיר, הדבר שייך לקבוצה הקודמת.']],
  ],
  differ: [
    [['Brown', 'חום'], [[['More lenient guidance', 'הדרכה מקילה יותר'], ['Yoatzot Halacha writes that light brown with no hint of red does not need to be shown.', 'באתר יועצות הלכה כתבו שחום בהיר בלי שום נטייה לאדום אינו מצריך שאלה.']], [['More careful guidance', 'הדרכה מחמירה יותר'], ['A Chabad guide lists brown, without distinction, among the colors to ask about.', 'מדריך של חב״ד מונה חום, בלי לחלק, בין הצבעים שיש לשאול עליהם.']]]],
    [['Yellow', 'צהוב'], [[['Shulchan Aruch', 'שולחן ערוך'], ['Lists yarok, a word that covers yellow and green, as tahor.', 'מונה ירוק, לשון הכוללת גם צהוב, כטהור.']], [['In practice', 'למעשה'], ['Pale yellow is generally accepted. A Chabad guide lists honey yellow and mustard as colors to ask about.', 'צהוב בהיר מקובל בדרך כלל. מדריך של חב״ד מונה צבע דבש וחרדל בין הצבעים שיש לשאול עליהם.']]]],
    [['Photos', 'תמונות'], [[['Many rabbonim', 'רבנים רבים'], ['Want the cloth itself. Cameras distort color, and a rav may tilt and turn the cloth in daylight.', 'מבקשים לראות את העד עצמו. המצלמה משנה צבעים, והרב מטה את העד לכאן ולכאן לאור היום.']], [['Some rabbonim', 'יש רבנים'], ['Do answer from photos, mainly with a color-calibrated system or when there is no one nearby. Ask yours before relying on it.', 'המשיבים על פי תמונה, בעיקר במערכת המכוילת לצבע או כשאין רב בקרבת מקום. יש לשאול את הרב לפני שסומכים על כך.']]]],
    [['Days before the hefsek tahara', 'ימי ההמתנה לפני הפסק טהרה'], [[['Ashkenazim, and some Sephardi communities', 'אשכנזים וחלק מקהילות הספרדים'], ['Five days, counting the first day. The hefsek is before sunset on the fifth.', 'חמישה ימים כולל היום הראשון. ההפסק נעשה ביום החמישי לפני השקיעה.']], [['Some Sephardi communities', 'חלק מקהילות הספרדים'], ['Four days, and the starting point of the count may differ.', 'ארבעה ימים, ותחילת המניין עשויה להיות שונה.']], [['Some families', 'יש משפחות'], ['Have a longer custom. Set your own number under Setup.', 'הנוהגות להמתין יותר. אפשר לקבוע את המספר בהגדרות.']]]],
    [['Bedikos in the seven days', 'הבדיקות בשבעה נקיים'], [[['The standard', 'לכתחילה'], ['Two each day, one in the morning and one before sunset.', 'שתיים בכל יום, אחת בבוקר ואחת לפני השקיעה.']], [['When some were missed or are difficult', 'כשנשכחה בדיקה או שיש קושי'], ['Ask. The first and seventh days are the most critical, and a rav can guide you.', 'יש לשאול. היום הראשון והשביעי הם העיקריים, והרב ידריך.']]]],
    [['Onah beinonis', 'עונה בינונית'], [[['Most poskim', 'רוב הפוסקים'], ['Day 30, counting the first day of the period as day one.', 'יום השלושים, כשיום הראייה נמנה כיום ראשון.']], [['Others', 'יש אומרים'], ['Day 31. Some couples keep both.', 'יום שלושים ואחד. יש הנוהגים בשניהם.']], [['Length', 'משך הזמן'], ['Some keep only the matching night or day, others the full 24 hours.', 'יש הפורשים רק באותה עונה, לילה או יום, ויש הפורשים כל המעת לעת.']]]],
    [['Or Zarua', 'אור זרוע'], [[['Those who keep it', 'הנוהגים כך'], ['Also separate during the onah before each expected time.', 'פורשים גם בעונה שלפני כל זמן צפוי.']], [['Those who do not', 'שאינם נוהגים כך'], ['Keep only the expected time itself.', 'פורשים רק בעונה הצפויה עצמה.']]]],
    [['Haflagah', 'הפלגה'], [[['Common count', 'המניין המקובל'], ['The number of days between the starts of the last two periods. This app uses it.', 'מספר הימים בין תחילת שתי הראיות האחרונות. כך מחשב הלוח.']], [['Chabad (Shulchan Aruch HaRav)', 'חב״ד (שולחן ערוך הרב)'], ['Counts onos, starting from the end of the earlier period. This app does not calculate it. Add the date your rav gives you under Setup.', 'מונים עונות, מסוף הראייה הקודמת. הלוח אינו מחשב זאת. אפשר להוסיף בהגדרות את התאריך שקבע הרב.']]]],
  ],
  sources: [
    [['Shulchan Aruch, Yoreh De’ah 188 (colors); see also 189 and 196', 'שולחן ערוך יורה דעה סימן קפ״ח (מראות); ראו גם קפ״ט וקצ״ו'], 'https://www.sefaria.org/Shulchan_Arukh%2C_Yoreh_De%27ah.188'],
    [['Yoatzot Halacha: asking about stains', 'יועצות הלכה: שאלות על כתמים'], 'https://www.yoatzot.org/632/'],
    [['Yoatzot Halacha: sending pictures of bedikos', 'יועצות הלכה: שליחת תמונות של בדיקות'], 'https://www.yoatzot.org/faq/sending-pictures-of-bedikot/'],
    [['Yoatzot Halacha: minimum wait', 'יועצות הלכה: ימי ההמתנה'], 'https://www.yoatzot.org/526/'],
    [['Yoatzot Halacha: anticipating the next period', 'יועצות הלכה: חישוב הוסתות'], 'https://www.yoatzot.org/672/'],
    [['Mikvah.org: Chabad guide', 'Mikvah.org: מדריך חב״ד'], 'https://mikvah.org/halachos-of-taharas-hamishpacha-chabad/niddah'],
    [['Din Online: onah beinonis', 'Din Online: עונה בינונית'], 'https://dinonline.org/2018/08/06/onah-beinonit/'],
  ],
};
