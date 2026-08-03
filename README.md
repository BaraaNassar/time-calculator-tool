# ميزان الوقت — Time Calculator Tool

أداة عربية لجمع المدد الزمنية وحساب مدة فيديوهات YouTube المنفردة وقوائم التشغيل دون مفتاح Google API.

## المزايا

- جمع المدد اليدوية بالأيام والساعات والدقائق والثواني.
- تحويل الأرقام العربية إلى إنجليزية أثناء الإدخال.
- حساب مدة فيديو YouTube منفرد عبر oEmbed وIFrame Player.
- اكتشاف Playlist تلقائيًا عند وجود `list=` في الرابط.
- حساب قوائم التشغيل عبر Netlify Function وخدمة `ytdl-apis.vercel.app`.
- حفظ نتيجة كل Playlist في `localStorage` لمدة 24 ساعة لتقليل استهلاك الطلبات.
- الاحتفاظ بأحدث 30 قائمة مخزنة فقط لمنع تضخم تخزين المتصفح.
- سجل محلي لآخر خمس عمليات ووضع داكن/مضيء.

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
├── netlify.toml
├── deploy.ps1
├── .gitignore
└── README.md
```

## طريقة حساب Playlist

1. تستخرج الواجهة معرّف القائمة من `list=`.
2. تبحث عن نتيجة صالحة في `timeCalculatorPlaylistCacheV1` داخل `localStorage`.
3. عند وجود نتيجة لم يمضِ عليها 24 ساعة، تُستخدم فورًا دون طلب جديد.
4. عند عدم وجودها، ترسل الواجهة طلب `POST` إلى `/api/get-playlist`.
5. تستدعي Netlify Function العنوان:

```text
https://ytdl-apis.vercel.app/api/playlist?playlistId=PLAYLIST_ID
```

6. تقرأ الدالة `Duration` أو `duration` من `contentDetails`، وتدعم مدة ISO 8601 مثل `PT1H2M3S` أو مدة الساعة مثل `01:02:03` أو عدد الثواني.
7. تعيد الدالة الثواني والدقائق وعدد الفيديوهات، ثم تحفظ الواجهة النتيجة في الكاش.

## الفيديوهات المنفردة

يظل منطق الفيديو الفردي كما هو: تتحقق الأداة من الفيديو عبر YouTube oEmbed، ثم تستخدم `getDuration()` من IFrame Player عندما لا تتضمن استجابة oEmbed المدة.

## التشغيل والنشر

- لا يحتاج المشروع إلى أي Environment Variable أو Google API Key.
- يحتاج حساب Playlist إلى نشر المشروع على Netlify حتى يعمل `/api/get-playlist`.
- يربط `netlify.toml` المسار السابق بملف `netlify/functions/get-playlist.js`.
- بعد رفع التعديلات إلى GitHub، نفّذ Deploy جديدًا في Netlify.

## التخزين المحلي

- `timeCalculatorTheme`: الوضع المختار.
- `timeCalculatorHistory`: آخر خمس عمليات.
- `timeCalculatorPlaylistCacheV1`: نتائج قوائم التشغيل لمدة 24 ساعة.

## ملاحظات

- الكاش محلي لكل متصفح وجهاز، ولا يقلل طلبات مستخدم آخر على جهاز آخر.
- إذا تغيرت Playlist، قد تبقى النتيجة القديمة حتى انتهاء مدة الكاش.
- يعتمد حساب القوائم على توفر وبنية استجابة خدمة خارجية؛ يعرض الموقع رسالة واضحة إذا تغيرت الخدمة أو أوقفت الطلبات.
