// ==================== منطق بازی بمب کلمات (انتخاب دسته بدون بن‌بست، Pass زنجیره‌ای، قفل Submit و Hint سروری) ====================
import {
  WORD_CATEGORIES,
  WORD_MAX_LIVES,
  WORD_ERROR_PENALTY_SEC,
  BOT_DIFFICULTY,
  DEFAULT_BOT_DIFFICULTY,
  toPersianDigits,
  escapeHtml,
  generateUniqueId
} from '../config.js';
import { state, getCurrentTurnPlayer, isMyOnlineTurn } from '../state.js';
import { getSyncedNow, getRemainingMs, renderBombTimerUI } from '../core/timer.js';
import { submitWordSuggestion } from '../online/reactions.js';
import { sfx } from '../audio.js';
import { haptic } from '../telegram.js';

// بانک واژگان گسترده و دسته‌بندی‌شده فارسی (حداقل ۲ تا ۳ برابر غنی‌تر در تمام دسته‌ها و حروف از جمله «و»)
const BUILTIN_WORDS_EXTENDED = {
  food: [
    'انار', 'انگور', 'انبه', 'آلبالو', 'آناناس', 'آلو', 'آلوچه', 'آجیل', 'آش', 'آبگوشت',
    'آبلیموناد', 'آبغوره', 'آبزرشک', 'ارده', 'اردهشیره', 'اسفناج', 'اسپاگتی', 'املت',
    'بادام', 'بادمجان', 'باقلا', 'باقالی', 'باقالیپلو', 'بامیه', 'بستنی', 'برنج', 'بربری',
    'بیسکویت', 'به', 'برگ', 'برگه', 'بشقاب', 'بیکر', 'بمبکباب',
    'پرتقال', 'پسته', 'پیاز', 'پیتزا', 'پاستا', 'پنیر', 'پفک', 'پوره', 'پلو', 'پشمک',
    'پیراشکی', 'پاپکورن', 'پودینگ', 'پرک', 'پیازچه',
    'توت', 'توتفرنگی', 'تمشک', 'تربچه', 'تره', 'تخممرغ', 'تافتون', 'تهچین', 'تنماهی',
    'ترشی', 'تارت', 'تاکو', 'توفو', 'ترخینه', 'تاسکباب',
    'خرما', 'خربزه', 'خیار', 'خامه', 'خورشت', 'خاگینه', 'خاویار', 'خیک',
    'دارچین', 'دوغ', 'دلمه', 'دیزی', 'دسر', 'دونات', 'دمپخت', 'دندهکباب',
    'زردآلو', 'زیتون', 'زرشک', 'زعفران', 'زنجبیل', 'زالزالک', 'زولبیا', 'زرشکپلو',
    'سیب', 'سیبزمینی', 'سنجد', 'سیر', 'سبزی', 'سوپ', 'سالاد', 'ساندویچ', 'سنگک', 'سمنو',
    'سوهان', 'سبزیپلو', 'سماق', 'سوسیس', 'سوفله', 'سمنوپزان',
    'شلیل', 'شفتالو', 'شلغم', 'شیر', 'شیرینی', 'شکلات', 'شربت', 'شلهزرد', 'شامی',
    'شکر', 'شیربرنج', 'شیرموز', 'شیرکاکائو', 'شنیسل',
    'طالبی', 'عدس', 'عدسپلو', 'عسل', 'عناب', 'عرقنعناع', 'عرقبیدمشک',
    'فندق', 'فلفل', 'فسنجان', 'فلافل', 'فرنی', 'فطیر', 'فرنیپزان',
    'قارچ', 'قند', 'قهوه', 'قرمهسبزی', 'قیمه', 'قطاب', 'قرابیه', 'قلیهماهی', 'قندپهلو',
    'کاهو', 'کدو', 'کرفس', 'کلم', 'کیوی', 'کشمش', 'کباب', 'کوکو', 'کوفته', 'کیک', 'کلوچه',
    'کره', 'کشک', 'کلهپاچه', 'کلمپلو', 'کاکائو', 'کیکیزدی', 'کماچ',
    'گردو', 'گوجه', 'گلابی', 'گیلاس', 'گندم', 'گز', 'گوشفیل', 'گلاب', 'گندمک',
    'لیمو', 'لوبیا', 'لواشک', 'لواش', 'لازانیا', 'لپه', 'لیموترش', 'لیموسبز',
    'موز', 'ماست', 'ماکارونی', 'ماهی', 'مرغ', 'مربا', 'میگو', 'موسیر', 'ماهیچه', 'مرغشکمپر', 'معجون',
    'نارنگی', 'نارگیل', 'نان', 'نخود', 'نعناع', 'نبات', 'نوشابه', 'نخودچی', 'نخودفرنگی',
    'والنوت', 'وافل', 'ورمیشل', 'ویفر', 'ونیل', 'وجیبرگر', 'ویتامینسی',
    'حلوا', 'هلو', 'هندوانه', 'هویج', 'هل', 'همبرگر', 'هاتداگ', 'هلوبرگ',
    'یخ', 'یخدربهشت'
  ],
  animal: [
    'اسب', 'الاغ', 'اردک', 'عقاب', 'افعی', 'آهو', 'آفتابپرست', 'آلباتروس', 'آهوبره',
    'ببر', 'بز', 'بزغاله', 'بلبل', 'بوقلمون', 'بوفالو', 'باراکودا', 'بتهوونمرغ', 'بزمجه',
    'پلنگ', 'پروانه', 'پنگوئن', 'پشه', 'پاندا', 'پیتون', 'پرستو', 'پیکا', 'پلاتیپوس',
    'تمساح', 'تشی', 'تذرو', 'تیهو', 'تاکین', 'تورنادوپرنده', 'تارانتولا',
    'جغد', 'جوجه', 'جیرجیرک', 'جگوار', 'جوجه‌تیغی', 'جلدک',
    'خرس', 'خرگوش', 'خروس', 'خفاش', 'خوک', 'خرچنگ', 'خروسکولی', 'خرسقطبی',
    'دلفین', 'دایناسور', 'دارکوب', 'دراج', 'دال', 'دراکولاخفاش', 'دوزیست',
    'روباه', 'رتیل', 'راسو', 'راکون', 'روباهصحرا', 'راشوه',
    'زرافه', 'زنبور', 'زالو', 'زاغ', 'زبرا', 'زنبورعسل', 'زاغی',
    'سگ', 'سمور', 'سنجاب', 'سوسمار', 'سوسک', 'سهره', 'سار', 'سفرهماهی', 'سگآبی', 'سنجاقک', 'سیلورفیش',
    'شیر', 'شتر', 'شترمرغ', 'شغال', 'شاهین', 'شمپانزه', 'شیرآبی', 'شپش',
    'طاووس', 'طوطی', 'عقرب', 'عنکبوت', 'طوطیبرزیلی',
    'فیل', 'فلامینگو', 'فک', 'فنک', 'فیلآبی', 'فاخته',
    'قو', 'قورباغه', 'قناری', 'قوچ', 'قرقاول', 'قمری', 'قاقم',
    'کبوتر', 'کبک', 'کرگدن', 'کروکودیل', 'کفتار', 'کلاغ', 'کوسه', 'کوالا', 'کانگورو', 'کرم', 'کنه', 'کرمابریشم', 'کپور',
    'گاو', 'گربه', 'گرگ', 'گوزن', 'گوسفند', 'گورخر', 'گوریل', 'گنجشک', 'گراز', 'گوساله', 'گربهوحشی', 'گکو',
    'لاکپشت', 'لکلک', 'لمور', 'ماهی', 'مار', 'مارمولک', 'مورچه', 'موش', 'میمون', 'مرغ', 'ملخ', 'مگس', 'مرغابی', 'مورچهخوار', 'مارکبرا', 'میش',
    'نهنگ', 'نرمتن', 'ناروال', 'نیلوفرآبیجانور',
    'وامبت', 'واکالابی', 'ورال', 'وزغ', 'ویزون', 'ویلدر',
    'هدهد', 'هزارپا', 'هاسکی', 'هما', 'همستر',
    'یوزپلنگ', 'یمام', 'یاک', 'یوکان'
  ],
  place: [
    'ایران', 'اصفهان', 'اهواز', 'اراک', 'اردبیل', 'ارومیه', 'ایلام', 'ابهر', 'انزلی', 'آبادان', 'آستارا', 'آمل', 'آلمان', 'آمریکا', 'آرژانتین', 'آفریقا', 'آسیا', 'اروپا', 'ایتالیا', 'اسپانیا', 'انگلیس', 'اتریش', 'استرالیا', 'افغانستان', 'امارات', 'اندونزی', 'اوکراین', 'آذربایجان', 'آتن', 'آمستردام',
    'بوشهر', 'بندرعباس', 'بجنورد', 'بیرجند', 'بابل', 'بابلسر', 'بم', 'بروجرد', 'بهشهر', 'برزیل', 'بلژیک', 'بلغارستان', 'برلین', 'بغداد', 'بیروت', 'بانه', 'برازجان', 'بندرلنگه', 'بولیوی',
    'پاریس', 'پاکستان', 'پرتغال', 'پکن', 'پراگ', 'پرو', 'لهستان', 'پالائو', 'پادوا',
    'تهران', 'تبریز', 'ترکیه', 'تایلند', 'تاجیکستان', 'ترکمنستان', 'تونس', 'توکیو', 'تورنتو', 'تربتحیدریه', 'تویسرکان', 'تیرانا',
    'جهرم', 'جیرفت', 'جزیره', 'ژاپن', 'جاکارتا', 'جنوا', 'جیبوتی',
    'خرمآباد', 'خرمشهر', 'خوی', 'خراسان', 'خوزستان', 'خلخال', 'خمین', 'خاش',
    'دماوند', 'دزفول', 'دامغان', 'درگهان', 'دبی', 'دانمارک', 'دهلی', 'دورود', 'دوحه',
    'رشت', 'رامسر', 'رفسنجان', 'ری', 'روسیه', 'رومانی', 'رم', 'ریاض', 'رباط',
    'زنجان', 'زاهدان', 'زابل', 'زرند', 'زلاندنو', 'زامبیا', 'زوریخ',
    'ساری', 'سمنان', 'سنندج', 'سبزوار', 'ساوه', 'سیرجان', 'سقز', 'سردشت', 'سوئد', 'سوئیس', 'سوریه', 'سنگاپور', 'سئول', 'سمنگان', 'سیدنی',
    'شیراز', 'شاهرود', 'شوش', 'شوشتر', 'شمیران', 'شانگهای', 'شهرکرد', 'شلمچه',
    'طبس', 'طالقان', 'عراق', 'عمان', 'عربستان', 'عدن',
    'فارس', 'فسا', 'فیروزآباد', 'فرانسه', 'فنلاند', 'فیلیپین', 'فومن', 'فلورانس',
    'قم', 'قزوین', 'قشم', 'قوچان', 'قائمشهر', 'قطر', 'قبرس', 'قاهره', 'قصرشیرین',
    'کرمان', 'کرج', 'کرمانشاه', 'کاشان', 'کیش', 'کازرون', 'کردستان', 'کانادا', 'کره', 'کویت', 'کلمبیا', 'کابل', 'کربلا', 'کنگان', 'کالیفرنیا',
    'گرگان', 'گنبد', 'گچساران', 'گیلان', 'گلستان', 'گرجستان', 'گناوه', 'غنا',
    'لار', 'لاهیجان', 'لرستان', 'لنگرود', 'لندن', 'لبنان', 'لهستان', 'لیبی', 'لیسبون',
    'مشهد', 'مازندران', 'مراغه', 'مرند', 'مهاباد', 'ملایر', 'مسجدسلیمان', 'میناب', 'مصر', 'مکزیک', 'مالزی', 'مجارستان', 'مراکش', 'مسکو', 'مادرید', 'مونیخ', 'میلان',
    'نیشابور', 'نوشهر', 'نور', 'نهاوند', 'نطنز', 'نروژ', 'نیویورک', 'نیجریه', 'نپال', 'نجف',
    'ونیز', 'وین', 'ونکوور', 'والنسیا', 'ورشو', 'ولز', 'ویرجینیا',
    'همدان', 'هرمزگان', 'هلند', 'هند', 'هنگکنگ', 'هاوایی', 'هلسینکی',
    'یزد', 'یاسوج', 'یونان', 'یمن', 'یوکوهاما'
  ],
  object: [
    'اتو', 'اره', 'استکان', 'اسکناس', 'آینه', 'آچار', 'آباژور', 'آلبوم', 'آنتن', 'آبنما',
    'بخاری', 'بشقاب', 'بطری', 'بیل', 'بالش', 'برس', 'بندکفش', 'بیسیم', 'بادبزن', 'بند',
    'پتو', 'پرده', 'پنجره', 'پریز', 'پنکه', 'پاککن', 'پرچم', 'پله', 'پاوربانک', 'پلاستر', 'پد',
    'تخت', 'تلفن', 'تلویزیون', 'ترازو', 'تسبیح', 'تبر', 'تابلو', 'تراش', 'تبلت', 'تور', 'تیرکمان',
    'جارو', 'جعبه', 'جاکفشی', 'جالیوانی', 'جلیقه', 'جاکتابی', 'جاسوئیچی',
    'چاقو', 'چنگال', 'چراغ', 'چتر', 'چمدان', 'چکش', 'چسب', 'چرخ', 'چوبلباسی', 'چراغقوه', 'چراغخواب',
    'خودکار', 'خطکش', 'خمیر', 'خنجر', 'خلخال', 'خورجین',
    'دفتر', 'در', 'دیگ', 'دوربین', 'دستمال', 'دستکش', 'دماسنج', 'دریل', 'دمپایی', 'دستهکلید',
    'رادیو', 'روفرشی', 'رختآویز', 'رنده', 'روبان', 'ریشتراش', 'رومیزی', 'رکاب',
    'زنگ', 'زنجیر', 'زین', 'زیرسیگاری', 'زیرانداز', 'زنگوله',
    'ساعت', 'سطل', 'سبد', 'سوزن', 'سماور', 'سینی', 'سشوار', 'سکه', 'سوهان', 'سیم', 'سنگ', 'سنجاق', 'سفره', 'ساک',
    'شانه', 'شمع', 'شیشه', 'شلوار', 'شال', 'شیرآب', 'شارژر', 'شلنگ', 'شومینه',
    'صندلی', 'صابون', 'صندوق', 'ضبط', 'طناب', 'ظرف', 'عینک', 'عصا', 'عطر', 'عروسک',
    'فنجان', 'فندک', 'فرش', 'فلاسک', 'فلش', 'فریزر', 'فیلتر', 'فانوس',
    'قاشق', 'قوری', 'قابلمه', 'قفل', 'قلم', 'قیچی', 'قالی', 'قاب', 'قنددان', 'قفس', 'قرقره',
    'کتاب', 'کفش', 'کلاه', 'کیف', 'کلید', 'کمد', 'کاسه', 'کبریت', 'کامپیوتر', 'کیبورد', 'کولر', 'کاغذ', 'کولهپشتی', 'کفگیر',
    'گوشی', 'گلدون', 'گلدان', 'گچ', 'گاز', 'گهواره', 'گوشواره', 'گیره', 'گونی',
    'لامپ', 'لیوان', 'لباس', 'لحاف', 'لوله', 'لپتاپ', 'لوستر', 'لنگه',
    'میز', 'مداد', 'مبل', 'ملافه', 'مسواک', 'مقوا', 'ملاقه', 'میکروفون', 'ماوس', 'مانیتور', 'میخ', 'مهره', 'مهر', 'مگنت',
    'نردبان', 'نخ', 'نمکدان', 'نگین', 'نوار', 'نی', 'ناخن‌گیر', 'نعلبکی',
    'وال', 'واشر', 'ویدیو', 'ویلون', 'وزنه', 'ویزا', 'واترمارک',
    'هدفون', 'هواپیما', 'یخچال', 'یقه', 'یراق'
  ],
  name: [
    'امیر', 'علی', 'احمد', 'ارسلان', 'امید', 'ایمان', 'اشکان', 'امین', 'ابوالفضل', 'آرش', 'آرمان', 'آرمین', 'آرین', 'آیدا', 'آتنا', 'آرزو', 'آوا', 'آزاده', 'آناهیتا', 'آلا', 'آراد', 'آروشا', 'آوین', 'آیلین',
    'بهرام', 'بهروز', 'بهنام', 'بهمن', 'بابک', 'باران', 'بهار', 'بهاره', 'بنفشه', 'بیتا', 'برزو', 'بردیا', 'بهنوش', 'بشار',
    'پویا', 'پارسا', 'پدرام', 'پیمان', 'پیام', 'پریسا', 'پروانه', 'پگاه', 'پریا', 'پانتهآ', 'پرهام', 'پانیذ', 'پرتو',
    'تینا', 'ترانه', 'تهمینه', 'تبسم', 'تارا', 'تورج', 'تیام', 'تکتم',
    'جواد', 'جعفر', 'جمشید', 'جلال', 'جاوید', 'ژاله', 'ژینو', 'ژیلا',
    'حسن', 'حسین', 'حمید', 'حامد', 'حسام', 'حافظ', 'حنانه', 'حدیث', 'حورا', 'حنیف', 'حبیب',
    'خشایار', 'خسرو', 'خدیجه', 'خاطره', 'خورشید',
    'داریوش', 'داوود', 'دانیال', 'دنیا', 'درسا', 'دلارام', 'دیبا', 'دلبر', 'دیاکو',
    'رضا', 'رامین', 'رسول', 'رحیم', 'روزبه', 'رهام', 'رها', 'رویا', 'ریحانه', 'رکسانا', 'روشنک', 'رامبد', 'رژین',
    'زکریا', 'زهرا', 'زینب', 'زیبا', 'زرین', 'ژینوس', 'زهره', 'زانیار',
    'سعید', 'سجاد', 'سهراب', 'سروش', 'سامان', 'سینا', 'ساسان', 'سیامک', 'سلیمان', 'سارا', 'سمیرا', 'سحر', 'سمانه', 'سودابه', 'ستاره', 'سوگند', 'سپیده', 'ساناز', 'سوسن', 'سهیلا', 'سولماز', 'سیاوش',
    'شهاب', 'شاهین', 'شایان', 'شهرام', 'شهریار', 'شیرین', 'شبنم', 'شیوا', 'شادی', 'شکوفه', 'شقایق', 'شهرزاد', 'شروین', 'شکیبا',
    'صادق', 'صابر', 'صالح', 'صدف', 'صبا', 'صغری', 'صنم', 'صفا',
    'طاها', 'طاهره', 'طناز', 'طیبه', 'طراوت',
    'عرفان', 'عباس', 'عادل', 'عماد', 'عطیه', 'عسل', 'عاطفه', 'علیرضا', 'عزیز',
    'فرهاد', 'فرزاد', 'فرشید', 'فرید', 'فواد', 'فاضل', 'فاطمه', 'فرشته', 'فریبا', 'فروغ', 'فرزانه', 'فرانک', 'فراز', 'فائزه',
    'قاسم', 'قدرت', 'قدسی', 'قباد', 'قنبر',
    'کیان', 'کامران', 'کاوه', 'کریم', 'کورش', 'کوروش', 'کیمیا', 'کتایون', 'کوثر', 'کیانا', 'کسری', 'کیارش',
    'گلناز', 'گیتی', 'گلاله', 'گلاره', 'گندم', 'گوهر',
    'لیلا', 'لادن', 'لاله', 'لعیا', 'لیدا', 'لنا',
    'محمد', 'مهدی', 'مجید', 'مسعود', 'محسن', 'مصطفی', 'میلاد', 'ماهان', 'مانی', 'مهران', 'مهرداد', 'مرتضی', 'میثم', 'منصور', 'مریم', 'مهسا', 'مینا', 'مرضیه', 'معصومه', 'محدثه', 'مهتاب', 'مونا', 'مژگان', 'ملیکا', 'مبینا', 'ماندانا', 'مائده', 'متین', 'مهرناز',
    'ناصر', 'نادر', 'نوید', 'نیما', 'نرگس', 'نازنین', 'نگار', 'نگین', 'ندا', 'نسترن', 'نسرین', 'نیلوفر', 'ناهید', 'نوشین', 'نیکا', 'نیکان',
    'وانیا', 'ولی', 'ویدا', 'ویانا', 'وحید', 'ونوس', 'وصال', 'وفا', 'ونداد', 'وردا', 'ویهان', 'واحد', 'ولید', 'وحدت',
    'هادی', 'هومن', 'هوشنگ', 'هدیه', 'هستی', 'هنگامه', 'هانیه', 'هلیا', 'همایون', 'هاله',
    'یاسر', 'یوسف', 'یونس', 'یاسمن', 'یلدا', 'یکتا', 'یسنا', 'یگانه', 'یاشار'
  ]
};

let wordsEventsCallbacks = {
  onSuccess: null,
  onMistake: null,
  onOutOfLives: null,
  onUseHint: null
};

let lastRejectedWord = '';
let lastRejectedCategoryId = 'food';
let wordSubmissionInFlight = false;
let hintRequestInFlight = false;

export function cleanupWordsGame() {
  wordSubmissionInFlight = false;
  hintRequestInFlight = false;
  hideWordInlineAlert();
}

// ==================== نرمال‌سازی حروف فارسی (ی/ي، ک/ك، آ/ا، حذف اعراب و نیم‌فاصله) ====================
export function normalizePersianWord(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/[\u200c\u200b\s\-_]/g, '')
    .replace(/[ي]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u065F\u0670]/g, '');
}

export function getFirstPersianLetter(word) {
  const norm = normalizePersianWord(word);
  for (let i = 0; i < norm.length; i++) {
    if (/^[\u0621-\u064A\u067E\u0686\u0698\u06AF\u06CC\u06A9]$/.test(norm[i])) {
      return norm[i];
    }
  }
  return 'س';
}

export function getLastPersianLetter(word) {
  const norm = normalizePersianWord(word);
  for (let i = norm.length - 1; i >= 0; i--) {
    if (/^[\u0621-\u064A\u067E\u0686\u0698\u06AF\u06CC\u06A9]$/.test(norm[i])) {
      return norm[i];
    }
  }
  return 'م';
}

// ==================== بارگذاری و پاکسازی فرهنگ لغت ====================
export async function ensureWordsDataLoaded() {
  if (state.dataCache.wordsDict) {
    return state.dataCache.wordsDict;
  }

  let remoteData = {};
  try {
    const res = await fetch('./data/words.json', { cache: 'default' });
    if (res.ok) {
      remoteData = await res.json();
    }
  } catch (e) {}

  const normalizedDict = {
    food: new Set(),
    animal: new Set(),
    place: new Set(),
    object: new Set(),
    name: new Set(),
    all: new Set()
  };

  Object.keys(BUILTIN_WORDS_EXTENDED).forEach((catId) => {
    const combinedList = [
      ...(Array.isArray(remoteData?.[catId]) ? remoteData[catId] : []),
      ...(BUILTIN_WORDS_EXTENDED[catId] || [])
    ];

    combinedList.forEach((w) => {
      const clean = normalizePersianWord(w);
      if (clean.length >= 2 && /^[\u0621-\u064A\u067E\u0686\u0698\u06AF\u06CC\u06A9]+$/.test(clean)) {
        normalizedDict[catId].add(clean);
        normalizedDict.all.add(clean);
      }
    });
  });

  state.dataCache.wordsDict = normalizedDict;
  return normalizedDict;
}

// شمارش کلمات معتبر و استفاده‌نشده برای یک حرف و دسته‌بندی مشخص
function getUnusedWordsForLetterAndCategory(dict, letter, categoryId, usedSet) {
  const reqNorm = normalizePersianWord(letter);
  const set = dict[categoryId];
  if (!set) return [];

  const available = [];
  for (const w of set) {
    if (!usedSet.has(w) && getFirstPersianLetter(w) === reqNorm) {
      available.push(w);
    }
  }
  return available;
}

// انتخاب دسته‌بندی که حداقل یک پاسخ معتبر و استفاده‌نشده داشته باشد
function pickValidCategoryAndLetter(dict, preferredLetter, usedWords = []) {
  const usedSet = new Set((usedWords || []).map(normalizePersianWord));
  let letter = normalizePersianWord(preferredLetter || 'س');

  let validCategories = WORD_CATEGORIES.filter(
    (cat) => getUnusedWordsForLetterAndCategory(dict, letter, cat.id, usedSet).length >= 1
  );

  if (validCategories.length === 0) {
    const fallbackLetters = ['س', 'ب', 'م', 'ک', 'ا', 'پ', 'ر', 'ش', 'د', 'ن', 'ت', 'گ', 'و'];
    for (const candidateLetter of fallbackLetters) {
      const catsForCandidate = WORD_CATEGORIES.filter(
        (cat) => getUnusedWordsForLetterAndCategory(dict, candidateLetter, cat.id, usedSet).length >= 1
      );
      if (catsForCandidate.length > 0) {
        letter = candidateLetter;
        validCategories = catsForCandidate;
        break;
      }
    }
  }

  const pool = validCategories.length > 0 ? validCategories : WORD_CATEGORIES;
  const richPool = pool.filter(
    (cat) => getUnusedWordsForLetterAndCategory(dict, letter, cat.id, usedSet).length >= 2
  );
  const finalPool = richPool.length > 0 ? richPool : pool;
  const chosenCat = finalPool[Math.floor(Math.random() * finalPool.length)];

  return {
    requiredLetter: letter,
    categoryId: chosenCat.id,
    categoryLabel: chosenCat.label
  };
}

// ساخت چالش اولیه در شروع هر راند بازی کلمات
export async function createInitialWordChallenge() {
  const dict = await ensureWordsDataLoaded();
  const seeds = ['سیب', 'باران', 'ایران', 'کتاب', 'دریا', 'مریم', 'پلنگ', 'تهران', 'انار', 'ستاره'];
  const seedWord = seeds[Math.floor(Math.random() * seeds.length)];
  const lastLetter = getLastPersianLetter(seedWord);
  const picked = pickValidCategoryAndLetter(dict, lastLetter, [seedWord]);

  return {
    challengeId: generateUniqueId('wrd'),
    type: 'words',
    seedWord,
    requiredLetter: picked.requiredLetter,
    categoryId: picked.categoryId,
    categoryLabel: picked.categoryLabel
  };
}

// ساخت چالش نوبت بعدی بر اساس آخرین کلمه زنجیره (پشتیبانی کامل از پاسخ صحیح و Pass)
export async function createNextWordChallenge(baseWord, usedWords = []) {
  const dict = await ensureWordsDataLoaded();
  const anchorWord = normalizePersianWord(baseWord) || 'سیب';
  const lastLetter = getLastPersianLetter(anchorWord);
  const picked = pickValidCategoryAndLetter(dict, lastLetter, usedWords);

  return {
    challengeId: generateUniqueId('wrd'),
    type: 'words',
    requiredLetter: picked.requiredLetter,
    categoryId: picked.categoryId,
    categoryLabel: picked.categoryLabel
  };
}

// ==================== اعتبارسنجی کلمه واردشده ====================
export async function validateSubmittedWord(rawInput, challenge, usedWords = []) {
  const dict = await ensureWordsDataLoaded();
  const cleanWord = normalizePersianWord(rawInput);

  if (cleanWord.length < 2) {
    return { valid: false, reason: 'کلمه باید حداقل ۲ حرف داشته باشد!', allowSuggest: false };
  }

  if (!/^[\u0621-\u064A\u067E\u0686\u0698\u06AF\u06CC\u06A9]+$/.test(cleanWord)) {
    return { valid: false, reason: 'فقط حروف فارسی مجاز است!', allowSuggest: false };
  }

  const requiredFirst = normalizePersianWord(challenge?.requiredLetter || 'س');
  const actualFirst = getFirstPersianLetter(cleanWord);
  if (actualFirst !== requiredFirst) {
    return {
      valid: false,
      reason: `کلمه باید با حرف «${challenge?.requiredLetter}» شروع شود!`,
      allowSuggest: false
    };
  }

  const usedSet = new Set((usedWords || []).map(normalizePersianWord));
  if (usedSet.has(cleanWord)) {
    return { valid: false, reason: 'این کلمه قبلاً در این راند استفاده شده است!', allowSuggest: false };
  }

  const catId = challenge?.categoryId || 'food';
  const catSet = dict[catId] || new Set();

  if (catSet.has(cleanWord)) {
    return { valid: true, cleanWord };
  }

  for (const cat of WORD_CATEGORIES) {
    if (cat.id !== catId && dict[cat.id]?.has(cleanWord)) {
      return {
        valid: false,
        reason: `این کلمه مربوط به «${cat.label}» است، نه «${challenge?.categoryLabel}»!`,
        allowSuggest: false
      };
    }
  }

  return {
    valid: false,
    reason: `«${rawInput.trim()}» در موضوع «${challenge?.categoryLabel}» ثبت نشده است!`,
    allowSuggest: true,
    cleanWord
  };
}

export function showWordInlineAlert(text, { allowSuggest = false, word = '', categoryId = 'food' } = {}) {
  const box = document.getElementById('word-inline-alert');
  const textEl = document.getElementById('word-inline-alert-text');
  const suggestBtn = document.getElementById('word-suggest-btn');
  if (!box || !textEl) return;

  lastRejectedWord = word;
  lastRejectedCategoryId = categoryId;

  textEl.textContent = text;
  box.className =
    'text-xs font-bold px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 flex items-center justify-between gap-2 animate-shake';
  box.classList.remove('hidden');

  if (suggestBtn) {
    if (allowSuggest && word) {
      suggestBtn.classList.remove('hidden');
      suggestBtn.disabled = false;
      suggestBtn.textContent = '+ پیشنهاد کلمه';
    } else {
      suggestBtn.classList.add('hidden');
    }
  }
}

export function hideWordInlineAlert() {
  const box = document.getElementById('word-inline-alert');
  if (box) box.classList.add('hidden');
}

// ==================== رندر رابط کاربری بمب کلمات ====================
export function renderWordsChallenge(challenge, { locked = false } = {}) {
  if (!challenge) return;

  const chainEl = document.getElementById('word-chain-list');
  const livesEl = document.getElementById('word-lives-badge');
  const hintBtn = document.getElementById('word-hint-btn');
  const letterEl = document.getElementById('word-required-letter');
  const catEl = document.getElementById('word-required-category');
  const inputEl = document.getElementById('word-input');
  const submitBtn = document.getElementById('word-submit-btn');

  if (letterEl) letterEl.textContent = challenge.requiredLetter || 'س';
  if (catEl) catEl.textContent = challenge.categoryLabel || '🍎 میوه و غذا';

  const lives = Math.max(0, Number(state.match.wordLives ?? WORD_MAX_LIVES));
  if (livesEl) {
    livesEl.textContent = lives > 0 ? '❤️'.repeat(lives) : '💔';
    livesEl.title = 'جان مشترک راند';
  }

  if (chainEl) {
    const recentWords = (state.match.wordChain || []).slice(-3);
    chainEl.innerHTML = recentWords
      .map(
        (w, i) => `
          <span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${
            i === recentWords.length - 1
              ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/35'
              : 'bg-slate-900 text-slate-400 border border-slate-800'
          }">${escapeHtml(w)}</span>
        `
      )
      .join('');
  }

  const currentPlayer = getCurrentTurnPlayer();
  const isFormLocked = locked || wordSubmissionInFlight;

  if (hintBtn) {
    hintBtn.disabled = isFormLocked || hintRequestInFlight || !currentPlayer || Boolean(currentPlayer.hintUsed);
  }

  if (inputEl) {
    inputEl.disabled = isFormLocked;
    inputEl.placeholder = locked
      ? 'در انتظار نوبت...'
      : `با «${challenge.requiredLetter}» بنویسید...`;
    if (!locked && document.activeElement !== inputEl && !wordSubmissionInFlight) {
      inputEl.value = '';
    }
  }

  if (submitBtn) {
    submitBtn.disabled = isFormLocked;
  }
}

// ==================== اتصال رویدادهای فرم (ضد ارسال تکراری + بررسی مجدد وضعیت پس از Async) ====================
export function bindWordsEvents({ onSuccess, onMistake, onOutOfLives, onUseHint } = {}) {
  wordsEventsCallbacks.onSuccess = typeof onSuccess === 'function' ? onSuccess : null;
  wordsEventsCallbacks.onMistake = typeof onMistake === 'function' ? onMistake : null;
  wordsEventsCallbacks.onOutOfLives = typeof onOutOfLives === 'function' ? onOutOfLives : null;
  wordsEventsCallbacks.onUseHint = typeof onUseHint === 'function' ? onUseHint : null;

  const formEl = document.getElementById('word-form');
  const inputEl = document.getElementById('word-input');
  const submitBtn = document.getElementById('word-submit-btn');
  const hintBtn = document.getElementById('word-hint-btn');
  const suggestBtn = document.getElementById('word-suggest-btn');

  if (formEl && inputEl) {
    formEl.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (wordSubmissionInFlight) return;
      if (!state.match.active || state.match.phase !== 'playing' || state.match.game !== 'words') return;
      if (state.match.isOnline && !isMyOnlineTurn()) return;

      const currentPlayer = getCurrentTurnPlayer();
      const challenge = state.match.currentChallenge;
      if (!currentPlayer || currentPlayer.isBot || !challenge) return;

      const expectedMatchId = state.match.matchId;
      const expectedChallengeId = challenge.challengeId;
      const expectedPlayerId = currentPlayer.id;
      const rawVal = inputEl.value;

      wordSubmissionInFlight = true;
      inputEl.disabled = true;
      if (submitBtn) submitBtn.disabled = true;

      try {
        const check = await validateSubmittedWord(rawVal, challenge, state.match.usedWords);

        if (
          !state.match.active ||
          state.match.phase !== 'playing' ||
          state.match.matchId !== expectedMatchId ||
          state.match.currentChallenge?.challengeId !== expectedChallengeId ||
          getCurrentTurnPlayer()?.id !== expectedPlayerId ||
          getRemainingMs(state.match.roundEndsAt) <= 0
        ) {
          return;
        }

        if (check.valid) {
          hideWordInlineAlert();
          inputEl.value = '';
          sfx.success();
          haptic('success');

          if (wordsEventsCallbacks.onSuccess) {
            await wordsEventsCallbacks.onSuccess(check.cleanWord, {
              matchId: expectedMatchId,
              challengeId: expectedChallengeId
            });
          }
          return;
        }

        const nextLives = Math.max(0, Number(state.match.wordLives ?? WORD_MAX_LIVES) - 1);
        const penaltyMs = WORD_ERROR_PENALTY_SEC * 1000;
        const newEndsAt = Math.max(getSyncedNow(), Number(state.match.roundEndsAt || 0) - penaltyMs);

        if (nextLives <= 0) {
          sfx.error();
          haptic('error');
          if (wordsEventsCallbacks.onOutOfLives) {
            await wordsEventsCallbacks.onOutOfLives('تمام ۳ جان کلمات تمام شد!', {
              matchId: expectedMatchId,
              challengeId: expectedChallengeId
            });
          }
          return;
        }

        if (wordsEventsCallbacks.onMistake) {
          const syncedOk = await wordsEventsCallbacks.onMistake({
            remainingLives: nextLives,
            newRoundEndsAt: newEndsAt,
            matchId: expectedMatchId,
            challengeId: expectedChallengeId
          });
          if (syncedOk === false) {
            return;
          }
        }

        state.match.wordLives = nextLives;
        state.match.roundEndsAt = newEndsAt;
        renderBombTimerUI(getRemainingMs(newEndsAt));

        const livesEl = document.getElementById('word-lives-badge');
        if (livesEl) {
          livesEl.textContent = nextLives > 0 ? '❤️'.repeat(nextLives) : '💔';
        }

        sfx.error();
        haptic('error');
        showWordInlineAlert(
          `${check.reason} (-${toPersianDigits(WORD_ERROR_PENALTY_SEC)} ثانیه)`,
          {
            allowSuggest: Boolean(check.allowSuggest),
            word: check.cleanWord || rawVal.trim(),
            categoryId: challenge.categoryId
          }
        );
      } finally {
        wordSubmissionInFlight = false;
        const stillMyTurn =
          state.match.active &&
          state.match.phase === 'playing' &&
          (!state.match.isOnline || isMyOnlineTurn());
        inputEl.disabled = !stillMyTurn;
        if (submitBtn) submitBtn.disabled = !stillMyTurn;
        if (stillMyTurn) {
          inputEl.focus();
          inputEl.select();
        }
      }
    });
  }

  if (hintBtn && inputEl) {
    hintBtn.addEventListener('click', async () => {
      if (hintBtn.disabled || hintRequestInFlight) return;
      if (!state.match.active || state.match.phase !== 'playing') return;
      if (state.match.isOnline && !isMyOnlineTurn()) return;

      const currentPlayer = getCurrentTurnPlayer();
      const challenge = state.match.currentChallenge;
      if (!currentPlayer || !challenge || currentPlayer.hintUsed) return;

      const expectedMatchId = state.match.matchId;
      const expectedChallengeId = challenge.challengeId;
      const expectedPlayerId = currentPlayer.id;

      hintRequestInFlight = true;
      hintBtn.disabled = true;

      try {
        const dict = await ensureWordsDataLoaded();

        if (
          !state.match.active ||
          state.match.phase !== 'playing' ||
          state.match.matchId !== expectedMatchId ||
          state.match.currentChallenge?.challengeId !== expectedChallengeId ||
          getCurrentTurnPlayer()?.id !== expectedPlayerId
        ) {
          return;
        }

        const usedSet = new Set((state.match.usedWords || []).map(normalizePersianWord));
        const available = getUnusedWordsForLetterAndCategory(
          dict,
          challenge.requiredLetter,
          challenge.categoryId,
          usedSet
        );

        if (available.length === 0) return;

        if (wordsEventsCallbacks.onUseHint) {
          const ok = await wordsEventsCallbacks.onUseHint(expectedPlayerId, {
            matchId: expectedMatchId,
            challengeId: expectedChallengeId
          });
          if (ok === false) return;
        }

        currentPlayer.hintUsed = true;
        const suggestion = available[Math.floor(Math.random() * available.length)];
        inputEl.value = suggestion;
        inputEl.focus();
        sfx.click();
        haptic('light');
      } finally {
        hintRequestInFlight = false;
        const pNow = getCurrentTurnPlayer();
        hintBtn.disabled = !pNow || Boolean(pNow.hintUsed);
      }
    });
  }

  if (suggestBtn) {
    suggestBtn.addEventListener('click', async () => {
      if (!lastRejectedWord || suggestBtn.disabled) return;
      suggestBtn.disabled = true;
      suggestBtn.textContent = '✓ ارسال شد';
      sfx.click();
      await submitWordSuggestion(lastRejectedWord, lastRejectedCategoryId);
    });
  }
}

// ==================== تصمیم‌گیری ربات هوشمند در بازی کلمات (متناسب با سطح دشواری) ====================
export async function pickWordBotMove(challenge, usedWords = [], difficulty = DEFAULT_BOT_DIFFICULTY) {
  const dict = await ensureWordsDataLoaded();
  const usedSet = new Set((usedWords || []).map(normalizePersianWord));
  const candidates = getUnusedWordsForLetterAndCategory(
    dict,
    challenge?.requiredLetter || 'س',
    challenge?.categoryId || 'food',
    usedSet
  );

  const diffCfg = BOT_DIFFICULTY[difficulty] || BOT_DIFFICULTY.normal;
  if (candidates.length === 0 || Math.random() > diffCfg.baseAccuracy) {
    return { success: false, reason: 'کلمه‌ای پیدا نکرد!' };
  }

  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  return { success: true, word: chosen };
}