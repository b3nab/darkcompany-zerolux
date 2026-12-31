package os.darkcompany.zerolux.drop

import android.content.ClipDescription
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.view.DragEvent
import android.view.View
import android.webkit.MimeTypeMap
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.UUID
import kotlin.concurrent.thread

/**
 * A view that takes what is dragged onto it from anywhere on the phone: a photo or a file of
 * another app beside this one.
 */
class ZeroluxDropModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ZeroluxDrop")

    View(ZeroluxDropView::class) {
      Events("onOver", "onTaking", "onFiles")

      // "images", "files", or nothing: then what is dragged is for whatever is under it.
      Prop("accepts") { view: ZeroluxDropView, accepts: String? -> view.accepts = accepts }
    }
  }
}

class ZeroluxDropView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onOver by EventDispatcher<Map<String, Any>>()
  private val onTaking by EventDispatcher<Map<String, Any>>()
  private val onFiles by EventDispatcher<Map<String, Any>>()
  var accepts: String? = null

  /**
   * What is dragged goes to whatever is in front: over everything else here, this is, so that a
   * field under it does not write the address of an image. What it does not take goes to them,
   * and so does every touch.
   */
  private val front = object : View(context), ReactPointerEventsView {
    override val pointerEvents = PointerEvents.NONE

    override fun onDragEvent(event: DragEvent): Boolean {
      when (event.action) {
        DragEvent.ACTION_DRAG_STARTED -> return takes(event.clipDescription)
        DragEvent.ACTION_DRAG_ENTERED -> onOver(mapOf("over" to true))
        DragEvent.ACTION_DRAG_EXITED, DragEvent.ACTION_DRAG_ENDED -> onOver(mapOf("over" to false))
        DragEvent.ACTION_DROP -> {
          onOver(mapOf("over" to false))
          return take(event)
        }
      }
      return true
    }
  }

  init {
    // As React Native's own views: what comes out of one inside is drawn whole.
    clipChildren = false
    front.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    addView(front)
  }

  // React Native lays out what is inside, not the row this would be of itself.

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(
      MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec)
    )
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    front.layout(0, 0, right - left, bottom - top)
  }

  private fun takes(what: ClipDescription?): Boolean {
    if (what == null || accepts == null) return false
    if (what.hasMimeType("image/*")) return true
    // Words and links are written where they are dropped.
    return accepts == "files" && (0 until what.mimeTypeCount).any { what.getMimeType(it) !in words }
  }

  /** Each file as it is where it comes from, copied among the app's own. */
  private fun take(event: DragEvent): Boolean {
    val clip = event.clipData ?: return false
    val dropped = (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
    if (dropped.isEmpty()) return false
    // Another app's files are read only while this is held.
    val allowed = appContext.currentActivity?.requestDragAndDropPermissions(event)
    onTaking(emptyMap())
    thread {
      val files = dropped.map { uri -> runCatching { keep(uri) }.getOrNull() }
      post {
        allowed?.release()
        val kept = files.filterNotNull()
        onFiles(mapOf("files" to kept, "failed" to files.size - kept.size))
      }
    }
    return true
  }

  private fun keep(uri: Uri): Map<String, String> {
    val resolver = context.contentResolver
    val type = resolver.getType(uri) ?: "application/octet-stream"
    val said = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    }
    val ending = MimeTypeMap.getSingleton().getExtensionFromMimeType(type)
    val name = (said ?: "File").replace('/', '-').let {
      if (it.contains('.') || ending == null) it else "$it.$ending"
    }
    val place = File(context.cacheDir, "dropped/${UUID.randomUUID()}/$name")
    place.parentFile?.mkdirs()
    requireNotNull(resolver.openInputStream(uri)).use { from ->
      place.outputStream().use { from.copyTo(it) }
    }
    return mapOf("uri" to Uri.fromFile(place).toString(), "name" to name, "type" to type)
  }

  private companion object {
    val words = setOf(
      ClipDescription.MIMETYPE_TEXT_PLAIN,
      ClipDescription.MIMETYPE_TEXT_HTML,
      ClipDescription.MIMETYPE_TEXT_URILIST,
      ClipDescription.MIMETYPE_TEXT_INTENT,
    )
  }
}
