/* Storefront copy defaults and plain-text catalog overrides. */
(() => {
  'use strict';
  const site = {
    en: {
      'nav.collections':'Collections','nav.shop':'Shop','nav.offers':'Offers','nav.bridal':'Bridal','nav.about':'About','nav.contact':'Contact','nav.order':'Order',
      'hero.eyebrow':'Saida, Lebanon · est. 2025',
      'hero.tag':'Every woman deserves to feel beautiful in her own way. Explore our collection, where elegance, confidence, and femininity come together.',
      'hero.cta1':'Order on WhatsApp','hero.cta2':'Explore collections','hero.scroll':'scroll',
      'mq.1':'Delivery all over Lebanon','mq.2':'Imported from Turkey','mq.3':'Bridal trousseau in one place','mq.4':'Open daily 10:00 – 5:00',
      'intro.eyebrow':'The boutique','intro.title':'Soft things for real days.',
      'intro.body':'Sama is a little yellow boutique in Saida with a big idea: lingerie and loungewear that feel like you — warm, comfortable, a bit playful, and never out of reach. Every piece is imported from Turkey and picked for how it feels on an ordinary Tuesday.',
      'intro.f1':'founded in Saida','intro.f2':'imported from Turkey','intro.f3':'delivery everywhere',
      'intro.pajamas.tag':'Sleepwear',
      'intro.pajamas.title':'Pajama sets',
      'intro.pajamas.caption':'Cotton, satin & fleece',
      'intro.lingerie.tag':'Everyday',
      'intro.lingerie.title':'Lingerie',
      'intro.lingerie.caption':'Bras, bralettes & sets',
      'intro.bridal.tag':'For the bride',
      'intro.bridal.title':'Bridal jihaz',
      'intro.bridal.caption':'Curated trousseau sets',
      'col.eyebrow':'Shop by collection','col.title':'Everything soft, in six shelves.',
      'col.1':'Pajama sets','col.1d':'Two-piece sets, shorts & long — cotton, satin, fleece.',
      'col.2':'Lingerie sets','col.2d':'Everyday bras & bralettes, soft lace, comfy fits.',
      'col.3':'Loungewear','col.3d':'Sweat sets, ribbed basics and oversized tees for home days.',
      'col.4':'Robes & kimonos','col.4d':'Satin, waffle and plush — the getting-ready essential.',
      'col.5':'Bridal boxes','col.5d':'Curated trousseau sets, wrapped and ready to gift.',
      'col.6':'Slippers & extras','col.6d':'Fluffy slippers, scrunchies, sleep masks and little gifts.',
      'col.cta':'Ask us on WhatsApp',
      'sc.eyebrow':'New in','sc.title':'Our shelves, photographed soon.',
      'sc.note':'This is a placeholder showcase. Real product photos, names and prices will be added here once the first shoot is done.',
      'sc.soon':'Coming soon','sc.p1':'Satin short set','sc.p2':'Lace bralette set','sc.p3':'Waffle robe','sc.p4':'Cotton pajama set','sc.p5':'Bridal night set','sc.p6':'Ribbed lounge set','sc.p7':'Fluffy slippers','sc.p8':'Gift box',
      'br.bg':'jihaz','br.eyebrow':'Brides-to-be','br.title':'Your jihaz, in one place.',
      'br.body':'From the wedding night to honeymoon mornings, we help brides complete their trousseau without running from shop to shop. Tell us your date and sizes, and we curate the rest — wrapped, labelled, delivered.',
      'br.cta':'Plan my trousseau',
      'br.s1':'Tell us your date','br.s1d':'Send us your wedding date, sizes and favourite colours on WhatsApp. We reply the same day.',
      'br.s2':'We curate your sets','br.s2d':'Wedding-night set, honeymoon pajamas, a robe for getting ready, everyday sets for the first months.',
      'br.s3':'Try it on in Saida','br.s3d':"Come by the boutique on Ghassan Hammoud Street, or we send photos and sizes if you're far.",
      'br.s4':'Wrapped & delivered','br.s4d':'Every box is wrapped with a daisy ribbon and delivered anywhere in Lebanon.',
      'br.c1':'Wedding-night set','br.c2':'Honeymoon pajamas','br.c3':'Satin robe','br.c4':'Everyday sets','br.c5':'Loungewear','br.c6':'Slippers','br.c7':'Gift wrapping',
      'ab.cap':'Saida, on the Mediterranean','ab.eyebrow':'About','ab.title':'Hello from Saida.',
      'ab.body':"Sama opened in 2025 on Ghassan Hammoud Street, right opposite Al-Amir wal Amira bookstore. We import feminine everyday pieces from Turkey and keep them affordable, because feeling good at home shouldn't be a luxury. Warm, playful, approachable — that's the whole idea.",
      'ab.p1':'Affordable, always','ab.p1d':'Boutique feel, everyday prices.',
      'ab.p2':'Imported from Turkey','ab.p2d':'Soft fabrics, careful finishing.',
      'ab.p3':'Feminine & everyday','ab.p3d':'Made to be lived in, not saved for later.',
      'ab.p4':'Delivery all over Lebanon','ab.p4d':'From Saida to your door.',
      'ct.eyebrow':'Visit or message','ct.title':'Come say hi.',
      'ct.addr':'Address','ct.addrv':'Ghassan Hammoud Street, opposite Al-Amir wal Amira Bookstore, Saida, Lebanon',
      'ct.hours':'Hours','ct.hoursv':'Daily 10:00 AM – 5:00 PM','ct.phone':'Phone & WhatsApp',
      'ct.delivery':'Delivery','ct.deliveryv':'All over Lebanon','ct.cta':'Order on WhatsApp','ct.map':'Open in Google Maps',
      'ab.more':'Read our story','ft.dev':'Developed by','pg.eyebrow':'Our story','pg.title':'A little yellow boutique in Saida.','pg.f1':'opened in Saida','pg.f2':'imported from Turkey','pg.f3':'delivery everywhere','pg.cta':'Come say hi, or order from your sofa.','pg.back':'Back to the shop',
      'ft.tag':'Feminine everyday lingerie & loungewear · Saida, Lebanon','wa.label':'Chat on WhatsApp'
    },
    ar: {
      'nav.collections':'المجموعات','nav.shop':'المتجر','nav.offers':'العروض','nav.bridal':'العرايس','nav.about':'عنّا','nav.contact':'تواصلي','nav.order':'اطلبي',
      'hero.eyebrow':'صيدا، لبنان · تأسّس 2025',
      'hero.tag':'كل امرأة تستحق أن تشعر بجمالها على طريقتها. اكتشفي مجموعتنا، حيث تلتقي الأناقة والثقة والأنوثة.',
      'hero.cta1':'اطلبي عبر واتساب','hero.cta2':'اكتشفي المجموعات','hero.scroll':'مرّري',
      'mq.1':'توصيل لكل لبنان','mq.2':'مستورد من تركيا','mq.3':'جهاز العروس في مكان واحد','mq.4':'يومياً من 10:00 حتى 5:00',
      'intro.eyebrow':'البوتيك','intro.title':'أشياء ناعمة لأيام حقيقية.',
      'intro.body':'سما بوتيك صغير أصفر في صيدا بفكرة كبيرة: لانجري ولباس منزلي يشبهك — دافئ، مريح، فيه شيء من المرح، وبسعر في متناول الجميع. كل قطعة مستوردة من تركيا ومختارة لإحساسها في يوم عادي.',
      'intro.f1':'تأسّس في صيدا','intro.f2':'مستورد من تركيا','intro.f3':'توصيل لكل المناطق',
      'intro.pajamas.tag':'ملابس النوم',
      'intro.pajamas.title':'أطقم بيجامات',
      'intro.pajamas.caption':'قطن، ساتان وفليس',
      'intro.lingerie.tag':'لكل يوم',
      'intro.lingerie.title':'لانجري',
      'intro.lingerie.caption':'حمالات وأطقم',
      'intro.bridal.tag':'للعروس',
      'intro.bridal.title':'جهاز العروس',
      'intro.bridal.caption':'أطقم مختارة لجهازكِ',
      'col.eyebrow':'تسوّقي حسب المجموعة','col.title':'كل ما هو ناعم، على ستة رفوف.',
      'col.1':'أطقم بيجامات','col.1d':'أطقم من قطعتين، قصيرة وطويلة — قطن، ساتان، فليس.',
      'col.2':'أطقم لانجري','col.2d':'صدريات يومية وبراليت، دانتيل ناعم، قصّات مريحة.',
      'col.3':'لباس منزلي','col.3d':'أطقم رياضية، أساسيات مضلّعة وتيشيرتات واسعة لأيام البيت.',
      'col.4':'أرواب وكيمونو','col.4d':'ساتان، وافل وقطيفة — أساسي التحضير.',
      'col.5':'بوكسات العروس','col.5d':'أطقم جهاز منسّقة، مغلّفة وجاهزة للإهداء.',
      'col.6':'شحاطات وإضافات','col.6d':'شحاطات ناعمة، ربطات شعر، أقنعة نوم وهدايا صغيرة.',
      'col.cta':'اسألينا عبر واتساب',
      'sc.eyebrow':'وصل حديثاً','sc.title':'رفوفنا، ستُصوَّر قريباً.',
      'sc.note':'هذا قسم مؤقت لعرض المنتجات. ستُضاف صور المنتجات الحقيقية وأسماؤها وأسعارها هنا بعد جلسة التصوير الأولى.',
      'sc.soon':'قريباً','sc.p1':'طقم ساتان قصير','sc.p2':'طقم براليت دانتيل','sc.p3':'روب وافل','sc.p4':'طقم بيجاما قطن','sc.p5':'طقم ليلة العرس','sc.p6':'طقم منزلي مضلّع','sc.p7':'شحاطات ناعمة','sc.p8':'بوكس هدية',
      'br.bg':'جهاز','br.eyebrow':'للعرايس','br.title':'جهازك، في مكان واحد.',
      'br.body':'من ليلة العرس إلى صباحات شهر العسل، نساعد العروس على إكمال جهازها من دون التنقّل بين المحلات. أخبرينا بموعدك ومقاساتك، ونحن ننسّق الباقي — مغلّف، مرتّب، وموصَّل.',
      'br.cta':'خطّطي جهازي',
      'br.s1':'أخبرينا بموعدك','br.s1d':'أرسلي لنا موعد العرس، المقاسات والألوان المفضّلة عبر واتساب. نردّ في اليوم نفسه.',
      'br.s2':'ننسّق أطقمك','br.s2d':'طقم ليلة العرس، بيجامات شهر العسل، روب للتحضير، وأطقم يومية للأشهر الأولى.',
      'br.s3':'جرّبي في صيدا','br.s3d':'مرّي على البوتيك في شارع غسان حمود، أو نرسل لك الصور والمقاسات إن كنتِ بعيدة.',
      'br.s4':'مغلّف وموصَّل','br.s4d':'كل بوكس يُغلَّف بشريطة الأقحوان ويُوصَّل إلى أي مكان في لبنان.',
      'br.c1':'طقم ليلة العرس','br.c2':'بيجامات شهر العسل','br.c3':'روب ساتان','br.c4':'أطقم يومية','br.c5':'لباس منزلي','br.c6':'شحاطات','br.c7':'تغليف الهدايا',
      'ab.cap':'صيدا، على المتوسّط','ab.eyebrow':'عنّا','ab.title':'مرحباً من صيدا.',
      'ab.body':'افتُتح سما عام 2025 في شارع غسان حمود، مقابل مكتبة الأمير والأميرة. نستورد قطعاً أنثوية يومية من تركيا ونبقيها بأسعار معقولة، لأن الشعور بالراحة في البيت لا يجب أن يكون ترفاً. دافئ، مرح، قريب — هذه هي الفكرة كلها.',
      'ab.p1':'أسعار معقولة دائماً','ab.p1d':'إحساس بوتيك، أسعار يومية.',
      'ab.p2':'مستورد من تركيا','ab.p2d':'أقمشة ناعمة، تشطيب متقن.',
      'ab.p3':'أنثوي ويومي','ab.p3d':'مصنوع ليُعاش فيه، لا ليُحفَظ لاحقاً.',
      'ab.p4':'توصيل لكل لبنان','ab.p4d':'من صيدا إلى بابك.',
      'ct.eyebrow':'زورينا أو راسلينا','ct.title':'تعالي سلّمي علينا.',
      'ct.addr':'العنوان','ct.addrv':'شارع غسان حمود، مقابل مكتبة الأمير والأميرة، صيدا، لبنان',
      'ct.hours':'الدوام','ct.hoursv':'يومياً 10:00 صباحاً – 5:00 مساءً','ct.phone':'هاتف وواتساب',
      'ct.delivery':'التوصيل','ct.deliveryv':'لكل لبنان','ct.cta':'اطلبي عبر واتساب','ct.map':'افتحي في خرائط غوغل',
      'ab.more':'اقرئي قصتنا','ft.dev':'تطوير','pg.eyebrow':'قصتنا','pg.title':'بوتيك صغير أصفر في صيدا.','pg.f1':'افتُتح في صيدا','pg.f2':'مستورد من تركيا','pg.f3':'توصيل لكل المناطق','pg.cta':'تعالي سلّمي علينا، أو اطلبي من كنبتك.','pg.back':'العودة إلى المتجر',
      'ft.tag':'لانجري ولباس منزلي أنثوي لكل يوم · صيدا، لبنان','wa.label':'راسلينا على واتساب'
    }
  };
  const shop = {
    en: {
      shopEyebrow: 'Shop', shopTitle: 'Pick your soft things.', shopNote: 'Prices in USD · pay on delivery · order confirmed on WhatsApp',
      add: 'Add to bag', added: 'Added to bag', quick: 'Quick view', size: 'Size', color: 'Colour', qty: 'Quantity',
      bag: 'Your bag', empty: 'Your bag is empty', emptySub: 'Add a few soft things and order them on WhatsApp.', browse: 'Browse the shop',
      subtotal: 'Subtotal', delivery: 'Delivery', deliveryNote: 'All over Lebanon · paid on delivery', checkout: 'Continue to checkout', orChat: 'or chat with us on WhatsApp', clear: 'Clear bag', remove: 'Remove', close: 'Close',
      backToBag: 'Back to bag', coTitle: 'Your details', coSub: 'We confirm every order by WhatsApp before delivery. Payment on delivery.', coName: 'Full name', coPhone: 'Phone (WhatsApp)', coAddress: 'Delivery address', coNotes: 'Notes (optional)', robot: "I'm not a robot", robotWorking: 'Checking…', robotOk: 'Verified', confirmOrder: 'Confirm order',
      doneTitle: 'Order received!', doneRef: 'Order number', doneSub: "We'll message you on WhatsApp shortly to confirm the details and delivery time.", doneChat: 'Send my order on WhatsApp', doneBack: 'Continue shopping',
      errName: 'Please enter your name.', errPhone: 'Please enter a valid phone number.', errAddress: 'Please enter your delivery address.', errRobot: 'Please tick "I\'m not a robot" first.', errNet: 'Could not send the order. Check your connection and try again.', errStock: 'is sold out — please remove it from your bag.',
      offersEyebrow: 'Offers', offersTitle: 'This week, a little sweeter.', offersNote: 'Offers apply while stock lasts. Mention the offer on WhatsApp and we take care of the rest.',
      save: 'Save', off: 'off', new: 'New', bestseller: 'Bestseller', bundle: 'Bundle', soldout: 'Sold out', soldoutToast: 'Sorry, this one is sold out',
      itemOne: '1 item', itemMany: '{count} items', noItems: 'Nothing here yet — check back soon.', noOffers: 'No offers right now — follow @sama_lingerie.lb for the next one.',
      waIntro: 'Hi Sama! I would like to order:', waTotal: 'Total', waName: 'Name:', waAddress: 'Address:', waNote: 'Notes (sizes, colours, gift wrap):',
      allCats: 'All', viewAll: 'View all offers', seeShop: 'Shop this offer'
    },
    ar: {
      shopEyebrow: 'المتجر', shopTitle: 'اختاري أشياءك الناعمة.', shopNote: 'الأسعار بالدولار · الدفع عند الاستلام · تأكيد الطلب عبر واتساب',
      add: 'أضيفي إلى الحقيبة', added: 'أُضيف إلى الحقيبة', quick: 'عرض سريع', size: 'المقاس', color: 'اللون', qty: 'الكمية',
      bag: 'حقيبتك', empty: 'حقيبتك فارغة', emptySub: 'أضيفي بعض الأشياء الناعمة واطلبيها عبر واتساب.', browse: 'تصفّحي المتجر',
      subtotal: 'المجموع', delivery: 'التوصيل', deliveryNote: 'لكل لبنان · يُدفع عند الاستلام', checkout: 'متابعة الطلب', orChat: 'أو راسلينا على واتساب', clear: 'إفراغ الحقيبة', remove: 'إزالة', close: 'إغلاق',
      backToBag: 'العودة إلى الحقيبة', coTitle: 'بياناتك', coSub: 'نؤكد كل طلب عبر واتساب قبل التوصيل. الدفع عند الاستلام.', coName: 'الاسم الكامل', coPhone: 'رقم الهاتف (واتساب)', coAddress: 'عنوان التوصيل', coNotes: 'ملاحظات (اختياري)', robot: 'أنا لست روبوتاً', robotWorking: 'جارٍ التحقق…', robotOk: 'تم التحقق', confirmOrder: 'تأكيد الطلب',
      doneTitle: 'استلمنا طلبك!', doneRef: 'رقم الطلب', doneSub: 'سنراسلك على واتساب قريباً لتأكيد التفاصيل وموعد التوصيل.', doneChat: 'أرسلي الطلب عبر واتساب', doneBack: 'متابعة التسوّق',
      errName: 'يرجى إدخال اسمك.', errPhone: 'يرجى إدخال رقم هاتف صحيح.', errAddress: 'يرجى إدخال عنوان التوصيل.', errRobot: 'يرجى تفعيل "أنا لست روبوتاً" أولاً.', errNet: 'تعذّر إرسال الطلب. تحقّقي من الاتصال وحاولي مجدداً.', errStock: 'نفدت كميته — يرجى إزالته من الحقيبة.',
      offersEyebrow: 'العروض', offersTitle: 'هذا الأسبوع، أحلى بقليل.', offersNote: 'العروض سارية حتى نفاد الكمية. اذكري العرض عبر واتساب ونهتم نحن بالباقي.',
      save: 'وفّري', off: 'خصم', new: 'جديد', bestseller: 'الأكثر مبيعاً', bundle: 'باقة', soldout: 'نفدت الكمية', soldoutToast: 'عذراً، نفدت كمية هذه القطعة',
      itemOne: 'قطعة واحدة', itemMany: '{count} قطع', noItems: 'لا شيء هنا بعد — عودي قريباً.', noOffers: 'لا عروض حالياً — تابعي @sama_lingerie.lb للعرض القادم.',
      waIntro: 'مرحباً سما! أودّ طلب:', waTotal: 'المجموع', waName: 'الاسم:', waAddress: 'العنوان:', waNote: 'ملاحظات (المقاسات، الألوان، التغليف):',
      allCats: 'الكل', viewAll: 'كل العروض', seeShop: 'تسوّقي هذا العرض'
    }
  };

  const extra = {
  "a11y.whatsapp": [
    "Chat on WhatsApp",
    "راسلي عبر واتساب"
  ],
  "a11y.instagram": [
    "Instagram @sama_lingerie.lb",
    "إنستغرام @sama_lingerie.lb"
  ],
  "a11y.home": [
    "Sama Lingerie — home",
    "سما لانجري — الرئيسية"
  ],
  "a11y.bag": [
    "Shopping bag",
    "حقيبة التسوق"
  ],
  "a11y.close": [
    "Close",
    "إغلاق"
  ],
  "a11y.menu": [
    "Menu",
    "القائمة"
  ],
  "a11y.openBag": [
    "Open bag",
    "افتحي الحقيبة"
  ],
  "a11y.language": [
    "Switch language",
    "تغيير اللغة"
  ],
  "a11y.categories": [
    "Categories",
    "المجموعات"
  ],
  "a11y.product": [
    "Product",
    "المنتج"
  ],
  "a11y.brand": [
    "Sama Lingerie",
    "سما لانجري"
  ],
  "a11y.footer": [
    "Footer",
    "أسفل الصفحة"
  ],
  "a11y.primary": [
    "Primary",
    "القائمة الرئيسية"
  ],
  "shop.phoneHint": [
    "76 910 051",
    "76 910 051"
  ],
  "shop.addressHint": [
    "Building, street, area, city",
    "المبنى، الشارع، المنطقة، المدينة"
  ],
  "a11y.map": [
    "Sama Lingerie on Google Maps",
    "سما لانجري على خرائط غوغل"
  ],
  "a11y.logo": [
    "sama",
    "سما"
  ],
  "a11y.logoLong": [
    "sama lingerie",
    "سما لانجري"
  ],
  "a11y.bridal": [
    "Bridal boxes",
    "بوكسات العروس"
  ],
  "a11y.bridePhoto": [
    "Bride getting ready in a satin robe",
    "عروس تتحضّر بروب ساتان"
  ],
  "a11y.lingerie": [
    "Lingerie sets",
    "أطقم لانجري"
  ],
  "a11y.loungewear": [
    "Loungewear",
    "ملابس البيت"
  ],
  "a11y.pajamas": [
    "Pajama sets",
    "أطقم بيجامات"
  ],
  "a11y.robes": [
    "Robes and kimonos",
    "أرواب وكيمونو"
  ],
  "a11y.castle": [
    "Sidon sea castle and the Mediterranean",
    "قلعة صيدا البحرية والبحر المتوسط"
  ],
  "a11y.robePhoto": [
    "Silk robe hanging in soft light",
    "روب حرير في ضوء ناعم"
  ],
  "a11y.slippers": [
    "Slippers and extras",
    "شحاطات وإضافات"
  ],
  "a11y.pajamaPhoto": [
    "Soft pajama set folded on a bed",
    "طقم بيجاما ناعم على السرير"
  ],
  "metadata.homeTitle": [
    "Sama Lingerie — Saida, Lebanon",
    "Sama Lingerie — Saida, Lebanon"
  ],
  "metadata.homeDescription": [
    "Sama Lingerie: feminine everyday lingerie, pajamas and loungewear imported from Turkey. Bridal trousseau (jihaz) in one place. Saida, Lebanon. Delivery all over Lebanon.",
    "Sama Lingerie: feminine everyday lingerie, pajamas and loungewear imported from Turkey. Bridal trousseau (jihaz) in one place. Saida, Lebanon. Delivery all over Lebanon."
  ],
  "metadata.homeSocialTitle": [
    "Sama Lingerie — soft things for real days",
    "Sama Lingerie — soft things for real days"
  ],
  "metadata.homeSocialDescription": [
    "Everyday lingerie, pajamas & loungewear in Saida. Bridal trousseau in one place. Order on WhatsApp.",
    "Everyday lingerie, pajamas & loungewear in Saida. Bridal trousseau in one place. Order on WhatsApp."
  ],
  "metadata.homeSocialName": [
    "Sama Lingerie",
    "Sama Lingerie"
  ],
  "contact.instagramHandle": [
    "@sama_lingerie.lb",
    "@sama_lingerie.lb"
  ],
  "contact.instagram": [
    "Instagram",
    "إنستغرام"
  ],
  "facts.origin": [
    "TR",
    "TR"
  ],
  "facts.delivery": [
    "LB",
    "LB"
  ],
  "facts.year": [
    "2025",
    "2025"
  ],
  "ft.copyright": [
    "© Sama Lingerie",
    "© Sama Lingerie"
  ],
  "a11y.saida": [
    "Saida on the Mediterranean",
    "صيدا على البحر المتوسط"
  ],
  "a11y.softLounge": [
    "Soft loungewear",
    "ملابس بيت ناعمة"
  ],
  "metadata.aboutTitle": [
    "About Sama Lingerie — our story, Saida",
    "About Sama Lingerie — our story, Saida"
  ],
  "metadata.aboutDescription": [
    "The story of Sama Lingerie: a little yellow boutique in Saida, Lebanon, with everyday lingerie, pajamas and loungewear imported from Turkey, and bridal trousseau in one place.",
    "The story of Sama Lingerie: a little yellow boutique in Saida, Lebanon, with everyday lingerie, pajamas and loungewear imported from Turkey, and bridal trousseau in one place."
  ],
  "metadata.aboutSocialTitle": [
    "About Sama Lingerie — our story",
    "About Sama Lingerie — our story"
  ],
  "metadata.aboutSocialDescription": [
    "A little yellow boutique in Saida: everyday lingerie and loungewear imported from Turkey, bridal trousseau in one place.",
    "A little yellow boutique in Saida: everyday lingerie and loungewear imported from Turkey, bridal trousseau in one place."
  ],
  "metadata.aboutSocialName": [
    "Sama Lingerie",
    "Sama Lingerie"
  ],
  "metadata.missingTitle": [
    "Page not found — Sama Lingerie",
    "Page not found — Sama Lingerie"
  ],
  "missing.title": [
    "Oops, nothing here.",
    "الصفحة غير موجودة."
  ],
  "missing.description": [
    "This page moved or never existed. The soft things are this way.",
    "ربما انتقلت هذه الصفحة. تصفّحي المتجر من هنا."
  ],
  "missing.back": [
    "Back to the shop",
    "العودة إلى المتجر"
  ],
  "ft.creditName": ["Arzware", "Arzware"],
  "shop.deliveryFee": ["Delivery fee", "رسوم التوصيل"],
  "shop.deliveryPending": ["To be confirmed", "بانتظار التأكيد"],
  "shop.totalDue": ["Total due", "المجموع المستحق"],
  "shop.beforeDelivery": ["Total before delivery", "المجموع قبل التوصيل"],
  "shop.deliveryArea": ["Delivery area", "منطقة التوصيل"],
  "shop.chooseArea": ["Choose your area", "اختاري منطقتكِ"],
  "shop.saidaArea": ["Inside Saida", "داخل صيدا"],
  "shop.lebanonArea": ["Elsewhere in Lebanon", "باقي مناطق لبنان"],
  "shop.saidaOffer": ["Free delivery inside Saida on orders over $40.", "توصيل مجاني داخل صيدا للطلبات فوق 40 دولار."],
  "shop.errDelivery": ["Please select your delivery area.", "يرجى اختيار منطقة التوصيل."],
  "shop.quoteChanged": ["Your total changed. Review the updated amounts and confirm again.", "تغيّر المجموع. راجعي الأسعار المحدّثة وأكّدي الطلب مجدداً."],
  "shop.doneStep": ["One last step: send us your order on WhatsApp so we can confirm it.", "خطوة أخيرة: أرسلي لنا طلبكِ عبر واتساب لنؤكّده."],
  "shop.waitTitle": ["Verify your order", "أكّدي طلبكِ"],
  "shop.waitText": ["Tap the button, then press send in WhatsApp. Your order reaches the store as soon as your message arrives.", "اضغطي الزر ثم أرسلي الرسالة في واتساب. يصل طلبكِ إلى المتجر فور وصول رسالتكِ."],
  "shop.waitButton": ["Verify on WhatsApp", "التأكيد عبر واتساب"],
  "shop.waitStatus": ["Waiting for your message…", "بانتظار رسالتكِ…"],
  "shop.waitEdit": ["Change number or order", "تعديل الرقم أو الطلب"],
  "shop.waitNumber": ["Your message came from a different number. Send it from the number above, or change the number on your order.", "وصلت رسالتكِ من رقم مختلف. أرسليها من الرقم أعلاه أو عدّلي الرقم في الطلب."],
  "shop.waitExpired": ["This order waited too long. Please confirm it again.", "انتهت مهلة هذا الطلب. يرجى تأكيده مجدداً."],
  "shop.waitVerified": ["Your number is verified and your order is with us. We’ll message you about the delivery time.", "تم تأكيد رقمكِ ووصلنا طلبكِ. سنراسلكِ بخصوص موعد التوصيل."],
  "shop.waitMessage": ["Hi Sama! Please verify my order {order}", "مرحباً سما! أرجو تأكيد طلبي رقم {order}"],
  "shop.doneSameNumber": ["Send it from the number on your order:", "أرسليه من الرقم المسجّل في الطلب:"],
  "shop.stockLimit": ["You’ve reached the available quantity for this item.", "وصلتِ إلى الكمية المتوفرة من هذه القطعة."],
  "shop.stockLimitShort": ["Available quantity in bag", "الكمية المتوفرة في الحقيبة"],
  "shop.stockAdjusted": ["Stock changed. Go back to your bag and adjust the quantity.", "تغيّرت الكمية المتوفرة. عودي إلى الحقيبة وعدّلي الكمية."],
  "shop.errNotes": ["Please review your notes and remove any angle brackets.", "راجعي الملاحظات واحذفي علامات الأقواس المثلّثة."],
  "shop.invoice": ["Download invoice", "تحميل الفاتورة"],
  "shop.priceSummary": ["Order totals", "ملخّص الأسعار"],
  "shop.qtyUp": [
    "Increase quantity",
    "زيدي الكمية"
  ],
  "shop.qtyDown": [
    "Decrease quantity",
    "خفّضي الكمية"
  ],
  "shop.errUnavailable": [
    "Remove unavailable items from your bag before checking out.",
    "احذفي القطع غير المتوفرة من حقيبتك قبل إتمام الطلب."
  ],
  "shop.errExpired": [
    "Verification expired. Tap the checkbox again.",
    "انتهت صلاحية التحقّق. اضغطي على الخانة مجدداً."
  ],
  "shop.errWait": ["Please wait a moment and try again.", "انتظري لحظة وحاولي مجدداً."],
  "shop.errRetry": [
    "We could not confirm your order. Tap Confirm order to retry the same request.",
    "لم نتمكّن من تأكيد طلبكِ. اضغطي على تأكيد الطلب لإعادة المحاولة."
  ],
  "shop.errPending": [
    "We could not confirm whether this order was received. Chat with us on WhatsApp before placing it again.",
    "لم نتمكّن من التحقق من استلام طلبكِ. راسلينا على واتساب قبل إعادة الطلب."
  ],
  "shop.codeSent": ["We sent a 6-digit code on WhatsApp to", "أرسلنا رمزاً من 6 أرقام عبر واتساب إلى"],
  "shop.codeLabel": ["WhatsApp code", "رمز واتساب"],
  "shop.codeResend": ["Send a new code", "إرسال رمز جديد"],
  "shop.codeResendIn": ["New code in {seconds}s", "رمز جديد بعد {seconds} ث"],
  "shop.codeEdit": ["Change number", "تغيير الرقم"],
  "shop.codeSkip": ["No WhatsApp or no code? Order without it and we will call you.", "لا يوجد واتساب أو لم يصل الرمز؟ أكملي الطلب وسنتصل بكِ."],
  "shop.errCode": ["That code is not right. Check it and try again.", "الرمز غير صحيح. راجعيه وحاولي مجدداً."],
  "shop.errCodeExpired": ["This code no longer works. Send a new one.", "انتهت صلاحية الرمز. اطلبي رمزاً جديداً."],
  "shop.errCodeUnsent": ["We could not send a code to this number. Check the number, or order without a code.", "تعذّر إرسال الرمز إلى هذا الرقم. راجعي الرقم أو أكملي الطلب بدون رمز."],
  "shop.smsNote": ["We confirm your number with a free code by SMS, sent by Google. Only the first time on this phone.", "نؤكد رقمكِ برمز مجاني عبر رسالة SMS من Google، وذلك في المرة الأولى فقط على هذا الهاتف."],
  "shop.smsSent": ["We sent a 6-digit code by SMS to", "أرسلنا رمزاً من 6 أرقام برسالة SMS إلى"],
  "shop.smsLabel": ["SMS code", "رمز الرسالة"],
  "shop.errSmsCountry": ["Enter a Lebanese mobile number to get the code. For another number, order with us on WhatsApp.", "أدخلي رقم هاتف خلوي لبناني ليصلكِ الرمز. لأي رقم آخر، اطلبي منا عبر واتساب."],
  "shop.errSmsUnsent": ["We could not send a code to this number. Check it, or order with us on WhatsApp.", "تعذّر إرسال الرمز إلى هذا الرقم. راجعيه أو اطلبي منا عبر واتساب."],
  "shop.errSmsBusy": ["We cannot send a code right now. Please order with us on WhatsApp.", "لا يمكننا إرسال رمز الآن. يرجى الطلب منا عبر واتساب."],
  "shop.bagMessage": ["Hi Sama! I would like to order:", "مرحباً سما! أودّ أن أطلب:"],
  "shop.errLimit": [
    "Too many orders from this phone or connection. Try again in an hour, or ask us on WhatsApp.",
    "طلبات كثيرة من هذا الرقم أو الاتصال. حاولي بعد ساعة أو راسلينا على واتساب."
  ],
  "shop.sizeGuide": ["Size guide (cm)", "دليل المقاسات (سم)"],
  "shop.sizeGuideNote": [
    "Approximate body measurements. Between two sizes? Take the larger one, or ask us on WhatsApp.",
    "قياسات الجسم تقريبية. بين مقاسين؟ اختاري الأكبر أو اسألينا على واتساب."
  ],
  "shop.sizeColumns": ["Size | Bust | Waist | Hips", "المقاس | الصدر | الخصر | الورك"],
  "shop.sizeS": ["82–88 | 64–70 | 90–96", "82–88 | 64–70 | 90–96"],
  "shop.sizeM": ["88–94 | 70–76 | 96–102", "88–94 | 70–76 | 96–102"],
  "shop.sizeL": ["94–101 | 76–84 | 102–109", "94–101 | 76–84 | 102–109"],
  "shop.sizeXL": ["101–109 | 84–92 | 109–117", "101–109 | 84–92 | 109–117"],
  "shop.sizeSM": ["82–94 | 64–76 | 90–102", "82–94 | 64–76 | 90–102"],
  "shop.sizeLXL": ["94–109 | 76–92 | 102–117", "94–109 | 76–92 | 102–117"],
  "shop.shoeColumns": ["Size | Foot length", "المقاس | طول القدم"],
  "shop.shoe36": ["22.5–23.5", "22.5–23.5"],
  "shop.shoe38": ["24–25", "24–25"],
  "shop.shoe40": ["25.5–26.5", "25.5–26.5"],
  "shop.sending": [
    "Sending…",
    "جارٍ الإرسال…"
  ],
  "shop.errorChat": [
    "Ask on WhatsApp",
    "استفسري عبر واتساب"
  ],
  "shop.orderMessage": [
    "Hi Sama! I confirm my order {order}",
    "مرحباً سما! أؤكّد طلبي رقم {order}"
  ],
  "shop.mainPhoto": [
    "Product photo {count}",
    "صورة المنتج {count}"
  ]
};
  const owns = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
  const defaults = Object.fromEntries(['en', 'ar'].map((language, index) => [
    language,
    {
      ...site[language],
      ...Object.fromEntries(Object.entries(shop[language]).map(([key, value]) => ['shop.' + key, value])),
      ...Object.fromEntries(Object.entries(extra).map(([key, value]) => [key, value[index]]))
    }
  ]));
  const root = document.documentElement;
  let overrides = {};
  const has = (key) => owns(defaults.en, key);
  function get(key, language = root.lang === 'ar' ? 'ar' : 'en') {
    if (!has(key)) return undefined;
    const custom = overrides[language];
    return owns(custom, key) && typeof custom[key] === 'string' && custom[key].trim() ? custom[key] : defaults[language][key] ?? defaults.en[key];
  }
  function apply() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const value = get(el.dataset.i18n);
      if (value !== undefined && value !== el.textContent) el.textContent = value;
    });
    for (const attr of ['alt', 'aria-label', 'placeholder', 'title', 'content']) {
      document.querySelectorAll(`[data-copy-${attr}]`).forEach((el) => {
        const value = get(el.getAttribute(`data-copy-${attr}`));
        if (value !== undefined) el.setAttribute(attr, value);
      });
    }
  }
  function setLanguage(lang, persist = false) {
    root.lang = lang === 'ar' ? 'ar' : 'en';
    root.dir = root.lang === 'ar' ? 'rtl' : 'ltr';
    if (persist) {
      try { localStorage.setItem('sama-lang', root.lang); } catch (error) {}
    }
    apply();
  }
  function setOverrides(copy) {
    overrides = copy || {};
    apply();
  }
  function switchLanguage() {
    setLanguage(root.lang === 'ar' ? 'en' : 'ar', true);
    window.SamaShop?.setLang();
  }
  window.SamaCopy = { defaults, has, get, setLanguage, setOverrides, switchLanguage };
  if (!document.currentScript.hasAttribute('data-copy-editor')) {
    let saved;
    try { saved = localStorage.getItem('sama-lang'); } catch (error) {}
    setLanguage(saved || root.lang);
    if (document.currentScript.hasAttribute('data-load-copy')) {
      fetch('/api/catalog').then((response) => response.ok ? response.json() : null)
        .then((data) => setOverrides(data?.about?.copy)).catch(() => {});
    }
  }
})();
