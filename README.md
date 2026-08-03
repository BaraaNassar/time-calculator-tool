# ميزان الوقت — Time Calculator Tool

أداة ويب عربية لجمع المدد الزمنية وحساب المدة الإجمالية لفيديوهات YouTube المنفردة وقوائم التشغيل. الواجهة ثابتة، بينما تُحسب قوائم التشغيل بأمان عبر Netlify Function حتى لا يظهر مفتاح YouTube في المتصفح.

## المزايا

- جمع أي عدد من المدد اليدوية بالأيام والساعات والدقائق والثواني.
- تحويل الأرقام العربية إلى إنجليزية أثناء الإدخال.
- حساب مدة فيديو YouTube منفرد بلا مفتاح ظاهر للمستخدم.
- اكتشاف رابط Playlist تلقائيًا عند وجود `list=` وحساب جميع فيديوهاته.
- جلب صفحات القائمة كاملة، ثم جلب مدد الفيديوهات على دفعات من 50.
- احتساب الفيديو المكرر في القائمة في كل موضع، وتوضيح عدد الفيديوهات غير المتاحة.
- حفظ آخر خمس عمليات والوضع المختار محليًا في المتصفح.

## هيكل المشروع

```text
time-calculator-tool/
├── index.html
├── css/
│   └── style.css
├── js/
│   ├── main.js
│   ├── time-calculator.js
│   ├── video-calculator.js
│   └── history.js
├── netlify/
│   └── functions/
│       └── get-playlist.js
├── .env.example
├── netlify.toml
├── deploy.ps1
├── .gitignore
└── README.md
```

## إعداد مفتاح YouTube بأمان

لا تضع المفتاح في `get-playlist.js` أو `netlify.toml` أو أي ملف يُرفع إلى GitHub. تستخدم الدالة متغير البيئة التالي:

```text
YOUTUBE_API_KEY
```

في Netlify افتح **Project configuration → Environment variables**، ثم أضف المتغير `YOUTUBE_API_KEY` وضع قيمته، مع إتاحته لنطاق Functions. بعد ذلك أعد نشر الموقع ليصل المتغير إلى الدالة.

يُفضّل تقييد المفتاح من Google Cloud بحيث يسمح فقط بـ **YouTube Data API v3**، ومراقبة الحصة من لوحة Google Cloud.

## طريقة الحساب

1. الرابط الفردي يُتحقق منه عبر YouTube oEmbed، ثم تُقرأ مدته من IFrame Player.
2. إذا احتوى الرابط على `list=` ترسل الواجهة طلب `POST` إلى `/api/get-playlist`.
3. يوجّه Netlify المسار إلى `netlify/functions/get-playlist.js`.
4. تجلب الدالة جميع صفحات `playlistItems.list`، بحد أقصى 50 عنصرًا لكل صفحة.
5. تجمع معرّفات الفيديوهات وتطلب `videos.list?part=contentDetails` على دفعات من 50.
6. تُحوّل مدد ISO 8601 إلى ثوانٍ، ثم تعيد `totalSeconds` و`totalMinutes` وعدد الفيديوهات للواجهة.

وُضع حد أمان قدره 1000 عنصر للقائمة الواحدة لتقليل إساءة استخدام حصة API وتجنب انتهاء مهلة الدالة.

## التشغيل المحلي

حاسبة الوقت والفيديوهات الفردية تعمل عند فتح `index.html`، لكن اختبار Playlist Function يحتاج Netlify CLI ومتغيرًا محليًا غير مرفوع:

```text
YOUTUBE_API_KEY=your_key_here
```

ثم شغّل المشروع عبر Netlify Dev. ملف `.env` مستثنى من Git تلقائيًا.

## النشر

يتضمن المشروع `deploy.ps1` لإنشاء/تحديث مستودع GitHub وربطه بـ Netlify. قبل النشر الإنتاجي تأكد من إضافة `YOUTUBE_API_KEY` في إعدادات Netlify، ثم أعد النشر.

إعدادات `netlify.toml` تربط مجلد `netlify/functions` وتحوّل `/api/get-playlist` إلى الدالة المناسبة.

## التخزين المحلي

- `timeCalculatorTheme`: الوضع المختار.
- `timeCalculatorHistory`: آخر خمس عمليات فقط.

## ملاحظات

- الفيديوهات الخاصة أو المحذوفة قد تُحتسب ضمن العناصر غير المتاحة ولا تدخل مدتها في المجموع.
- القوائم التي تتجاوز 1000 عنصر تعيد رسالة واضحة بدل نتيجة جزئية.
- البث المباشر قد يعيد مدة مختلفة عن مدة حدث مسجل عادي.
