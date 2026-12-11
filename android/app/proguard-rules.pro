-keep class com.kui.interpreter.network.** { *; }
-keep class com.kui.interpreter.domain.** { *; }
-keepattributes Signature,InnerClasses,EnclosingMethod
-keepclassmembers class * {
    @kotlinx.serialization.Serializable <fields>;
}
-dontwarn okhttp3.**
-dontwarn org.conscrypt.**
